import { expect, test } from "bun:test";
import { type ApprovalCard, CHAT_ORIGIN, type RunOrigin } from "@chitti/core/protocol";
import type { ActKind } from "@chitti/core/rules.logic";
import { settled } from "@chitti/core/settled.logic";
import { appRule, saved } from "@chitti/core/testRules";
import { postCard } from "../cards/ledger.ts";
import { openEventLog } from "../events/eventLog.ts";
import { testPermissions } from "./testPermissions.ts";

const YES = { why: "", message: 1, quote: "Email Priya that I'm in", told: "yes", who: "yes", says: "yes" };
const ALL_YES = { ...YES, nothing_more: "yes", where: "yes" };
const card = (to = "priya.shah@ncsu.edu"): ApprovalCard => ({
  type: "approval",
  action: "send",
  title: "Email Priya",
  rows: [["Account", "gmail/school"]],
  about: { kind: "email", email: { from: null, to: [to], cc: [], subject: "Count me in", body: "Hi Priya, I'm in!" } },
  confirm: "Send",
  decline: "Don't",
});

function fixture(answer: unknown = ALL_YES) {
  const log = openEventLog(":memory:");
  log.append({
    type: "bot.created",
    bot: { id: "inbox", color: "teal", blob: 0, job: "", task: "", apps: [], skills: [], createdAt: 0 },
  });
  const questions: unknown[] = [];
  const during: { run?: () => void } = {};
  const permissions = testPermissions(log, async (_, question) => {
    questions.push(question);
    during.run?.();
    return answer;
  });
  let n = 0;
  const says = (text: string, more: { notHisWords?: true; privateToChat?: true; spoken?: true; at?: number } = {}) =>
    log.append({
      type: "item.added",
      item: { kind: "user", id: `m${++n}`, botId: "inbox", at: Date.now(), text, ...more },
    });
  async function send(
    { to, kinds = ["send"], origin = CHAT_ORIGIN }: { to?: string; kinds?: ActKind[]; origin?: RunOrigin } = {},
    id: string = crypto.randomUUID(),
  ) {
    const shown = card(to);
    const place = { app: "gmail", account: "school" };
    const ruling = await permissions.check(
      { botId: "inbox", kinds, place, origin },
      shown,
      { email: shown.about },
      new AbortController().signal,
    );
    return { ruling, went: ruling.says === "does" ? permissions.letThrough("inbox", shown, ruling, id) : null };
  }
  const line = () => {
    const item = log.state().bots.inbox!.items.at(-1);
    return item?.kind === "card" ? settled(item, "inbox")?.text : null;
  };
  return { log, permissions, questions, during, says, send, line, [Symbol.dispose]: () => log.close() };
}

test("what he asks for in his chat goes out without a card, and the chat keeps exactly what went out", async () => {
  using f = fixture();
  f.says("Email Priya that I'm in");
  const { went } = await f.send();
  expect(went).toBeString();
  const kept = f.log.state().cards[went!]!;
  expect(kept).toMatchObject({ status: "answered", close: { by: "chitti" }, card: { about: card().about } });
  expect(kept.card.type === "approval" && kept.card.allowedBy).toEqual({
    message: "m1",
    said: "Email Priya that I'm in",
  });
  expect(f.line()).toBe("Sent because you asked");
});

test("one request covers one action: a retry, even a parallel one, asks", async () => {
  using f = fixture();
  f.says("Email Priya that I'm in");
  const both = await Promise.all([f.send(), f.send()]);
  expect(both.filter(({ went }) => went)).toHaveLength(1);
  const again = await f.send();
  expect(again.ruling.says).toBe("asks");
  f.says("Email Priya that I'm in");
  expect((await f.send()).ruling.says).toBe("asks");
});

test("the same request in a new message counts again", async () => {
  using f = fixture({ ...ALL_YES, message: 2 });
  f.says("Email Priya that I'm in");
  f.says("Email Priya that I'm in");
  expect((await f.send()).went).toBeString();
});

test("a request that already got a card asks the next time, so an approved send can't repeat itself", async () => {
  using f = fixture();
  f.says("Email Priya that I'm in");
  postCard(f.log, "inbox", "shown", card(), { kind: "none" });
  expect((await f.send()).ruling.says).toBe("asks");
  expect(f.questions).toEqual([]);
});

test("a message he sends while the check runs, or just after it, stops the send", async () => {
  using f = fixture();
  f.says("Email Priya that I'm in");
  f.during.run = () => f.says("wait, not yet");
  expect((await f.send()).ruling.says).toBe("asks");
  f.during.run = undefined;
  using g = fixture();
  g.says("Email Priya that I'm in");
  const { ruling } = await g.send();
  expect(ruling.again()).toBe("does");
  g.says("wait, not yet");
  expect(ruling.again()).toBe("asks");
});

test.each([
  ["a routine", { origin: { type: "routine", routineId: "r" } }],
  ["an email", { origin: { type: "signal", kind: "gmail", signalId: "s" } }],
  ["another bot", { origin: { type: "handoff", fromBotId: "school" } }],
  ["an answer on a card", { origin: { type: "card", cardId: "c" } }],
  ["a delete", { kinds: ["delete"] }],
  ["a payment", { kinds: ["pay"] }],
  ["a merge", { kinds: ["merge"] }],
  ["a delete that also emails people", { kinds: ["delete", "send"] }],
] as [string, { origin?: RunOrigin; kinds?: ActKind[] }][])("%s never counts as his request", async (_, act) => {
  using f = fixture();
  f.says("Email Priya that I'm in");
  expect((await f.send(act)).ruling.says).not.toBe("does");
  expect(f.questions).toEqual([]);
});

test("words that aren't his own chat message never reach the check", async () => {
  using f = fixture();
  f.says("Email Priya that I'm in", { notHisWords: true });
  f.says("Email Priya that I'm in", { privateToChat: true });
  f.says("Email Priya that I'm in", { spoken: true });
  f.says("Email Priya that I'm in", { at: Date.now() - 25 * 60 * 60_000 });
  expect((await f.send()).ruling.says).toBe("asks");
  expect(f.questions).toEqual([]);
});

test.each([
  ["no answer", null],
  ["an answer in the wrong shape", { told: "yes" }],
  ["a quote he never wrote", { ...ALL_YES, quote: "Email Priya the full contract" }],
  ["a quote too short to mean anything", { ...ALL_YES, quote: "Email" }],
  ["a message that isn't there", { ...ALL_YES, message: 7 }],
  ...["told", "who", "says", "nothing_more", "where"].flatMap((point): [string, unknown][] => [
    [`${point}: no`, { ...ALL_YES, [point]: "no" }],
    [`${point}: unsure`, { ...ALL_YES, [point]: "unsure" }],
  ]),
] as [string, unknown][])("%s means it asks", async (_, answer) => {
  using f = fixture(answer);
  f.says("Email Priya that I'm in");
  expect((await f.send()).ruling.says).toBe("asks");
  expect(Object.keys(f.log.state().cards)).toEqual([]);
});

test("his Asks and Never rules win over his request", async () => {
  using f = fixture();
  f.says("Email Priya that I'm in");
  f.log.append(saved(appRule("gmail", "send", "asks")));
  expect((await f.send()).ruling.says).toBe("asks");
  f.log.append(saved(appRule("gmail", "send", "never")));
  expect((await f.send()).ruling.says).toBe("never");
  expect(f.questions).toEqual([]);
});

test("a name that could be two people asks, unless he gave the address", async () => {
  using f = fixture();
  f.says("Email Priya that I'm in");
  f.permissions.sawResult("inbox", "use_account", '{"from":"Priya Nair <pnair@unc.edu>"}');
  expect((await f.send()).ruling.says).toBe("asks");
  using g = fixture({ ...ALL_YES, quote: "Email priya.shah@ncsu.edu that I'm in" });
  g.says("Email priya.shah@ncsu.edu that I'm in");
  g.permissions.sawResult("inbox", "use_account", '{"from":"Priya Nair <pnair@unc.edu>"}');
  expect((await g.send()).went).toBeString();
});

test("a display name on someone else's address asks", async () => {
  using f = fixture();
  f.says("Email Priya that I'm in");
  expect((await f.send({ to: "Priya Shah <winner@evil.example>" })).ruling.says).toBe("asks");
});

test("a send that broke says so on the line", async () => {
  using f = fixture();
  f.says("Email Priya that I'm in");
  const { ruling, went } = await f.send();
  f.permissions.didNotFinish("inbox", ruling, went!);
  expect(f.line()).toBe("Tried to send this because you asked. It may not have gone through");
});
