import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CardAnswer, ChatItemOf, Command } from "@chitti/core/protocol";
import { createCards } from "../cards/cards.ts";
import { decide } from "../commands/commands.logic.ts";
import { openEventLog } from "../events/eventLog.ts";
import { createLeases } from "../leases/leases.ts";
import type { ChittiChrome } from "./chittiChrome.ts";
import { type FakeCard, fakeOp, fakeToken } from "./fakeOp.ts";
import { loginTools } from "./loginTools.ts";
import type { PasskeyStore } from "./passkeys.ts";
import { onePassword } from "./vault.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const clean of cleanups.splice(0)) clean();
});

const VISA: FakeCard = {
  id: "visa",
  title: "Travel Visa",
  number: "4242424242424242",
  expiry: "203001",
  code: "731",
  name: "Rowan Test",
};
const HOSTS = { number: "pay.example.net", code: "pay.example.net", name: "shop.example.com" };
const NAMES = ["number", "code", "name"] as const;

function setup(cards: FakeCard[] = [VISA]) {
  const dir = mkdtempSync(join(tmpdir(), "chitti-card-test-"));
  const log = openEventLog(join(dir, "events.sqlite"));
  const abort = new AbortController();
  cleanups.push(() => {
    abort.abort();
    log.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const run = (command: Command) =>
    log.commit(crypto.randomUUID(), (state) => decide(state, command, Date.now(), () => crypto.randomUUID()));
  run({ type: "bot.create", id: "errands", about: "", apps: [] });
  const typed: { name: string; host: string }[] = [];
  const cdp = {
    close() {},
    on: () => () => {},
    async send(
      method: string,
      params: {
        objectId?: string;
        backendNodeId?: number;
        functionDeclaration?: string;
        arguments?: { value: string }[];
      },
    ) {
      const name = params.objectId as (typeof NAMES)[number];
      if (method === "Runtime.evaluate") return { result: { value: "complete" } };
      if (method === "Page.getFrameTree") return { frameTree: { frame: { loaderId: "document" } } };
      if (method === "DOM.getDocument")
        return {
          root: {
            nodeName: "HTML",
            children: NAMES.map((_, index) => ({ backendNodeId: index, nodeName: "INPUT" })),
          },
        };
      if (method === "DOM.resolveNode") return { object: { objectId: NAMES[params.backendNodeId!] } };
      if (method !== "Runtime.callFunctionOn") return {};
      if (params.functionDeclaration!.includes("dispatchEvent")) {
        typed.push({ host: params.arguments![0]!.value, name: params.arguments![1]!.value });
        return { result: { value: "filled" } };
      }
      if (params.functionDeclaration!.includes("isConnected")) return { result: { value: HOSTS[name] } };
      return { result: { value: { host: HOSTS[name], kind: "field", type: "text", label: name, text: "" } } };
    },
  };
  const target = { id: "tab", type: "page", url: "https://shop.example.com/checkout", title: "Checkout" };
  const service = loginTools({
    chromeFor: async () => ({ pages: async () => [target], connect: async () => cdp }) as unknown as ChittiChrome,
    leases: createLeases(log),
    vault: onePassword(fakeToken(), fakeOp([], ["agent"], cards).command),
    passkeys: { attach: async () => {} } as unknown as PasskeyStore,
    log,
    cards: createCards(log, () => crypto.randomUUID(), 2000),
  });
  const call = (tool: string, input: object = {}) =>
    service.tools
      .find((entry) => entry.name === tool)!
      .run({ site: "shop.example.com", ...input }, { botId: "errands", signal: abort.signal });
  const fill = () =>
    call("fill_card", { fields: { number: "document-0", code: "document-1", name: "document-2" } }) as Promise<string>;
  const waitCard = async () => {
    for (let n = 0; n < 100; n++) {
      const card = log
        .state()
        .bots.errands!.items.findLast((item): item is ChatItemOf<"card"> => item.kind === "card" && !item.answer);
      if (card) return card;
      await Bun.sleep(5);
    }
    throw new Error("no card");
  };
  const answer = (itemId: string, value: CardAnswer, via?: "notification" | "call") =>
    run({ type: "card.answer", botId: "errands", itemId, answer: value, ...(via ? { via } : {}) });
  return { log, run, service, typed, call, fill, waitCard, answer };
}

test("he picks a saved card every time; it can't be always allowed or answered away from the card", async () => {
  const f = setup();
  for (const round of [1, 2]) {
    const waiting = f.fill();
    const item = await f.waitCard();
    expect(item.card).toMatchObject({ saved: "card", host: "shop.example.com", frames: ["pay.example.net"] });
    const [choice] = f.service.choices(item.id)!;
    expect(choice).toMatchObject({ title: "Travel Visa", account: "4242" });
    const pick = { type: "login-permission" as const, choice: choice!.ref };
    expect(f.answer(item.id, { ...pick, decision: "always" })).toMatchObject({
      error: "A saved card is asked for every time.",
    });
    expect(f.answer(item.id, { ...pick, decision: "once" }, "notification")).toMatchObject({
      error: "Choose a card on the private card.",
    });
    expect(f.answer(item.id, { ...pick, decision: "once" }, "call")).toMatchObject({
      error: "Choose a card on the private card.",
    });
    expect(f.answer(item.id, { type: "login-permission", decision: "once" })).toMatchObject({
      error: "Choose a card on the private card.",
    });
    f.answer(item.id, { ...pick, decision: "once" });
    expect(await waiting).toStartWith('Chitti filled the saved card "Travel Visa". Nothing is bought yet.');
    expect(f.typed).toHaveLength(3 * round);
    expect(f.service.choices(item.id)).toBeNull();
  }
  expect(f.typed.slice(0, 3)).toEqual([
    { name: "number", host: "pay.example.net" },
    { name: "code", host: "pay.example.net" },
    { name: "name", host: "shop.example.com" },
  ]);
  expect(JSON.stringify(f.log.state())).not.toContain(VISA.number);
});

test("after No the bot isn't asked again until he writes, and signing in there still works", async () => {
  const f = setup();
  const waiting = f.fill();
  f.answer((await f.waitCard()).id, { type: "login-permission", decision: "no" });
  expect(await waiting).toStartWith("He said no to using a saved card here.");
  expect(await f.fill()).toStartWith("He said no to using a saved card here.");
  expect(await f.call("sign_in")).toStartWith("Fields and buttons:");
  expect(f.typed).toEqual([]);
  f.run({ type: "chat.send", botId: "errands", text: "Try the card again." });
  const again = f.fill();
  const item = await f.waitCard();
  f.answer(item.id, { type: "login-permission", decision: "once", choice: f.service.choices(item.id)![0]!.ref });
  expect(await again).toStartWith("Chitti filled the saved card");
});

test("with no saved card, or one missing its code, he enters it himself", async () => {
  const none = setup([]);
  expect(await none.fill()).toContain("no saved card in the vaults bots can use. Call need_you");
  expect(Object.keys(none.log.state().cards)).toEqual([]);
  const missing = setup([{ ...VISA, code: "" }]);
  const waiting = missing.fill();
  const item = await missing.waitCard();
  missing.answer(item.id, {
    type: "login-permission",
    decision: "once",
    choice: missing.service.choices(item.id)![0]!.ref,
  });
  expect(await waiting).toContain("security code. Call need_you");
  expect(missing.typed).toEqual([]);
});
