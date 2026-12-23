import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CardAnswer, ChatItemOf, Command } from "@chitti/core/protocol";
import { createApprovals } from "../approvals/approvals.ts";
import { testPermissions } from "../approvals/testPermissions.ts";
import { APPROVAL_ASKED, createCards } from "../cards/cards.ts";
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

function setup(saved: FakeCard[] = [VISA]) {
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
  run({ type: "bot.create", id: "errands", job: "", apps: [] });
  const typed: { name: string; host: string }[] = [];
  const page: { unfit?: string } = {};
  const cdp = {
    close() {},
    on: () => () => {},
    async send(
      method: string,
      params: {
        objectId?: string;
        backendNodeId?: number;
        functionDeclaration?: string;
        arguments?: { value: string | boolean }[];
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
        const [host, field, , write] = params.arguments!.map(({ value }) => value);
        if (!write) return { result: { value: field === page.unfit ? "unfit" : "fits" } };
        typed.push({ host: String(host), name: String(field) });
        return { result: { value: "filled" } };
      }
      if (params.functionDeclaration!.includes("isConnected"))
        return { result: { value: { host: HOSTS[name], address: `https://${HOSTS[name]}/` } } };
      return { result: { value: { host: HOSTS[name], kind: "field", type: "text", label: name, text: "" } } };
    },
  };
  const target = { id: "tab", type: "page", url: "https://shop.example.com/checkout", title: "Checkout" };
  const tabs = { all: [target], shown: target.id };
  const chrome = {
    pages: async () => tabs.all,
    activePage: async (pages: (typeof target)[]) => pages.find((page) => page.id === tabs.shown) ?? null,
    connect: async (tab: typeof target) => ({
      ...cdp,
      send: async (...args: Parameters<typeof cdp.send>) =>
        tab.id !== target.id && args[0] === "Page.getFrameTree"
          ? { frameTree: { frame: { loaderId: "othertab" } } }
          : cdp.send(...args),
    }),
  } as unknown as ChittiChrome;
  const cards = createCards(log, () => crypto.randomUUID(), 2000);
  const service = loginTools({
    chromeFor: async () => chrome,
    leases: createLeases(log),
    vault: onePassword(fakeToken(), fakeOp([], ["agent"], saved).command),
    passkeys: { attach: async () => {} } as unknown as PasskeyStore,
    log,
    cards,
    permissions: testPermissions(log),
    accounts: null,
    emailedCode: async () => null,
  });
  const approvals = createApprovals({
    permissions: testPermissions(log),
    log,
    cards,
    newId: () => crypto.randomUUID(),
    botsHome: dir,
  });
  const confirmPay = () =>
    approvals.tool.run(
      {
        action: "pay",
        title: "Pay $24.50?",
        site: "https://shop.example.com/checkout",
        details: [],
        payment: { amount: "$24.50", card: "Visa ending 4242" },
      },
      { botId: "errands", signal: abort.signal },
    );
  const call = (tool: string, input: object = {}) =>
    service.tools
      .find((entry) => entry.name === tool)!
      .run({ site: "shop.example.com", ...input }, { botId: "errands", signal: abort.signal });
  const fill = (site = "shop.example.com") =>
    call("fill_card", {
      site,
      fields: { number: "document-0", code: "document-1", name: "document-2" },
    }) as Promise<string>;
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
  const pick = (item: ChatItemOf<"card">) =>
    answer(item.id, { type: "login-permission", decision: "once", choice: service.choices(item.id)![0]!.ref });
  return { log, run, service, typed, page, tabs, target, call, fill, waitCard, answer, pick, confirmPay };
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

test("the card goes into the tab that listed the fields, though another tab on the same address is showing now", async () => {
  for (const site of ["https://shop.example.com/checkout", "shop.example.com"]) {
    const f = setup();
    f.tabs.all = [{ ...f.target, id: "receipt" }, f.target];
    expect(await f.call("fill_card", { site })).toContain('document-0 text "number"');
    f.tabs.shown = "receipt";
    const waiting = f.fill(site);
    f.pick(await f.waitCard());
    expect(await waiting).toStartWith('Chitti filled the saved card "Travel Visa".');
    expect(f.typed).toHaveLength(3);
  }
});

test("when the tab that listed the fields is gone, nothing is typed into the other one", async () => {
  const f = setup();
  const other = { ...f.target, id: "receipt" };
  f.tabs.all = [other, f.target];
  await f.call("fill_card");
  f.tabs.all = [other];
  expect(await f.fill()).toStartWith("The page changed, so nothing was filled.");
  expect(f.typed).toEqual([]);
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

test("a card that doesn't fit one field is typed into none of them", async () => {
  const f = setup();
  f.page.unfit = "code";
  const waiting = f.fill();
  f.pick(await f.waitCard());
  expect(await waiting).toStartWith("failed: the saved card doesn't fit this form.");
  expect(f.typed).toEqual([]);
});

test("taking over while the picker is open closes it and types nothing", async () => {
  const f = setup();
  const waiting = f.fill().catch((error) => error.message);
  const item = await f.waitCard();
  const choice = f.service.choices(item.id)![0]!.ref;
  f.run({ type: "screen.take", botId: "errands", screen: "tab", itemId: null });
  expect(await waiting).toBe("Kausthubh has the screen.");
  expect(f.log.state().cards[item.id]!.status).toBe("withdrawn");
  expect(f.answer(item.id, { type: "login-permission", decision: "once", choice })).toHaveProperty("error");
  f.run({ type: "screen.give", botId: "errands", heldMs: 5000, cancel: false });
  expect(f.typed).toEqual([]);
  expect(await f.confirmPay()).toBe(APPROVAL_ASKED);
});

test("picking a card or saying No never answers the payment, which asks on its own card", async () => {
  for (const decision of ["once", "no"] as const) {
    const f = setup();
    const waiting = f.fill();
    const item = await f.waitCard();
    if (decision === "once") f.pick(item);
    else f.answer(item.id, { type: "login-permission", decision });
    await waiting;
    expect(await f.confirmPay()).toBe(APPROVAL_ASKED);
    const pay = Object.values(f.log.state().cards).find((card) => card.type === "approval")!;
    expect(pay.status).toBe("open");
    expect(f.answer(pay.id, { type: "approve", always: true })).toMatchObject({
      error: "Always allow doesn't cover this approval.",
    });
  }
});
