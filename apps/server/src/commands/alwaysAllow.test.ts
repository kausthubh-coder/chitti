import { afterEach, expect, test } from "bun:test";
import type { ApprovalCard, Card, CardAnswer, Command } from "@chitti/core/protocol";
import { loginAccessFor } from "@chitti/core/rules.logic";
import { alwaysOffer } from "@chitti/core/settled.logic";
import { cardPosted, postCard } from "../cards/ledger.ts";
import { openEventLog } from "../events/eventLog.ts";
import { decide } from "./commands.logic.ts";

const now = 60_000;
const send: ApprovalCard = {
  type: "approval",
  action: "send",
  title: "Send this to Maya?",
  site: "https://mail.google.com",
  rows: [],
  confirm: "Send",
  decline: "Not now",
};
const pay: ApprovalCard = { ...send, action: "pay", payment: { amount: "$12.20", card: "Visa ending 4242" } };
const login: Card = {
  type: "login-permission",
  host: "vercel.com",
  site: "vercel.com",
  itemId: "vault-1",
  owner: null,
};
const phone: Card = { type: "phone-access", plugin: "messages", action: "send a text" };
const once: CardAnswer = { type: "login-permission", decision: "once" };

const logs: ReturnType<typeof openEventLog>[] = [];
afterEach(() => {
  for (const log of logs.splice(0)) log.close();
});

function fixture() {
  const log = openEventLog(":memory:", () => now);
  logs.push(log);
  let n = 0;
  const run = (command: Command) => {
    const id = `command-${++n}`;
    return log.commit(id, (state) => decide(state, command, now, () => `new-${++n}`, id));
  };
  run({ type: "bot.create", id: "inbox", job: "", apps: [] });
  const post = (itemId: string, card: Card) => postCard(log, "inbox", itemId, card, { kind: "message" }, now);
  const answer = (itemId: string, value: CardAnswer) =>
    run({ type: "card.answer", botId: "inbox", itemId, answer: value });
  const always = (itemId: string, botId = "inbox") => run({ type: "card.always", botId, itemId });
  const offer = (itemId: string) => alwaysOffer(log.state(), log.state().cards[itemId])?.label ?? null;
  return { log, run, post, answer, always, offer };
}

const REFUSED = { ok: false as const, error: "Always allow doesn't cover this card." };

test("after a yes, always allow saves the approval for that bot, site and kind of action, once", () => {
  const f = fixture();
  f.post("a", send);
  expect(f.always("a")).toMatchObject(REFUSED);
  f.answer("a", { type: "approve" });
  expect(f.offer("a")).toBe("Always allow: inbox can send on mail.google.com without asking");
  expect(f.always("a")).toMatchObject({ ok: true });
  expect(Object.values(f.log.state().rules)).toEqual([
    {
      id: expect.any(String),
      says: "does",
      botId: "inbox",
      kinds: ["send"],
      where: { type: "site", site: "https://mail.google.com" },
      savedAt: now,
    },
  ]);
  expect(f.offer("a")).toBeNull();
  expect(f.always("a")).toMatchObject(REFUSED);
});

test.each([
  ["a payment", pay],
  ["a merge", { ...send, action: "merge" }],
  ["an approval with no site", { ...send, site: undefined }],
  ["a send that an email started", { ...send, origin: { type: "signal", kind: "gmail" } }],
] as [string, ApprovalCard][])("%s can never be always allowed", (_name, card) => {
  const f = fixture();
  f.post("a", card);
  f.answer("a", { type: "approve" });
  expect(f.log.state().cards.a?.status).toBe("answered");
  expect(f.offer("a")).toBeNull();
  expect(f.always("a")).toMatchObject(REFUSED);
  expect(f.log.state().rules).toEqual({});
});

test("a no, a card Chitti closed, and another bot's card can't be always allowed", () => {
  const f = fixture();
  f.post("no", send);
  f.answer("no", { type: "decline" });
  expect(f.always("no")).toMatchObject(REFUSED);
  f.post("gone", { ...send, title: "Send this to Jordan?" });
  f.log.append({
    type: "card.closed",
    botId: "inbox",
    itemId: "gone",
    close: {
      status: "answered",
      why: "answer",
      by: "chitti",
      via: "chitti",
      answer: { type: "approve" },
      commandId: null,
    },
  });
  expect(f.always("gone")).toMatchObject(REFUSED);
  f.run({ type: "bot.create", id: "school", job: "", apps: [] });
  f.post("yes", { ...send, title: "Send this to Priya?" });
  f.answer("yes", { type: "approve" });
  expect(f.always("yes", "school")).toMatchObject(REFUSED);
});

test("a login he allowed once can be always allowed, unless a coding thread asked or it is a saved card", () => {
  const f = fixture();
  f.post("a", login);
  f.answer("a", once);
  expect(f.offer("a")).toBe("Always allow inbox to use it");
  expect(f.always("a")).toMatchObject({ ok: true });
  expect(loginAccessFor(f.log.state(), "inbox", "vault-1")).toBe("allow");

  const posted = cardPosted(
    f.log.state(),
    "inbox",
    "thread",
    { ...login, itemId: "vault-2" },
    { kind: "message" },
    now,
  );
  if (posted.type !== "item.added" || posted.item.kind !== "card") throw new Error("not a card");
  f.log.append({ ...posted, item: { ...posted.item, fromThread: { id: "t", title: "critly" } } });
  f.answer("thread", once);
  expect(f.always("thread")).toMatchObject(REFUSED);

  f.post("card", { ...login, itemId: "vault-3", saved: "card" });
  f.answer("card", once);
  expect(f.always("card")).toMatchObject(REFUSED);
});

test("the login he picked from a list is the one that gets always allowed", () => {
  const f = fixture();
  const choice = "7b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d";
  f.post("a", { ...login, itemId: undefined, choices: [choice] });
  f.answer("a", { ...once, choice } as CardAnswer);
  expect(f.always("a")).toMatchObject(REFUSED);
  f.log.append({ type: "card.login", botId: "inbox", itemId: "a", login: "vault-9" });
  expect(f.always("a")).toMatchObject({ ok: true });
  expect(loginAccessFor(f.log.state(), "inbox", "vault-9")).toBe("allow");
});

test("phone access he allowed once can be always allowed", () => {
  const f = fixture();
  f.post("a", phone);
  f.answer("a", { type: "access", decision: "once" });
  expect(f.offer("a")).toBe("Always allow inbox to use Text messages");
  expect(f.always("a")).toMatchObject({ ok: true });
  expect(f.log.state().bots.inbox?.bot.apps).toEqual(["phone.messages"]);
  expect(f.always("a")).toMatchObject(REFUSED);
});
