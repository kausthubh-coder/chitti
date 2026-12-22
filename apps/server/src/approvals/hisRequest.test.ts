import { expect, test } from "bun:test";
import {
  type ApprovalCard,
  type Attachment,
  CHAT_ORIGIN,
  type EmailDraft,
  type Quote,
  type RunOrigin,
} from "@chitti/core/protocol";
import type { ActKind } from "@chitti/core/rules.logic";
import { settled, whyAllowed } from "@chitti/core/settled.logic";
import { appRule, saved } from "@chitti/core/testRules";
import { closeCard, postCard } from "../cards/ledger.ts";
import { openEventLog } from "../events/eventLog.ts";
import { testPermissions } from "./testPermissions.ts";

const YES = { why: "", message: 1, quote: "Email Priya that I'm in", told: "yes", who: "yes", says: "yes" };
const ALL_YES = { ...YES, nothing_more: "yes", where: "yes", not_done: "yes" };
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
  const shows = (text: string) =>
    log.append({
      type: "item.added",
      item: { kind: "bot", id: `m${++n}`, botId: "inbox", at: Date.now(), text, harness: "claude" },
    });
  const says = (
    text: string,
    more: {
      notHisWords?: true;
      privateToChat?: true;
      spoken?: true;
      at?: number;
      attachments?: Attachment[];
      replyTo?: Quote;
    } = {},
  ) =>
    log.append({
      type: "item.added",
      item: { kind: "user", id: `m${++n}`, botId: "inbox", at: Date.now(), text, ...more },
    });
  async function send(
    {
      to,
      kinds = ["send"],
      origin = CHAT_ORIGIN,
      card: shown = card(to),
    }: { to?: string; kinds?: ActKind[]; origin?: RunOrigin; card?: ApprovalCard } = {},
    id: string = crypto.randomUUID(),
  ) {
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
    return item?.kind === "card" && item.card.type === "approval" && settled(item) ? whyAllowed(item.card) : null;
  };
  return { log, permissions, questions, during, says, shows, send, line, [Symbol.dispose]: () => log.close() };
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
  ...["told", "who", "says", "nothing_more", "where", "not_done"].flatMap((point): [string, unknown][] => [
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

test("one message to two people covers each of them once, one by one or side by side", async () => {
  using f = fixture({ ...ALL_YES, quote: "Email Priya and Sam that I'm in" });
  f.says("Email Priya and Sam that I'm in");
  const both = await Promise.all([f.send(), f.send({ to: "sam.ortiz@ncsu.edu" })]);
  expect(both.map(({ went }) => typeof went)).toEqual(["string", "string"]);
  expect((await f.send()).ruling.says).toBe("asks");
  expect((await f.send({ to: "Sam <SAM.ortiz@ncsu.edu>" })).ruling.says).toBe("asks");
  expect(f.questions).toHaveLength(2);
});

test("the small model is told what already went out from his message", async () => {
  using f = fixture({ ...ALL_YES, quote: "Email Priya and Sam that I'm in" });
  f.says("Email Priya and Sam that I'm in");
  await f.send();
  await f.send({ to: "sam.ortiz@ncsu.edu" });
  expect((f.questions[1] as { done: unknown }).done).toEqual([
    { message: 1, action: "send", title: "Email Priya", to: ["priya.shah@ncsu.edu"] },
  ]);
});

const DRAFT = `Here's what I'd send:

> **From:** kvn@ncsu.edu
> **To:** priya.shah@ncsu.edu
> **Subject:** Count me in
>
> Hi Priya, I'm in for 5pm!

Want me to send it?`;
const SEND_IT = { why: "", told: "yes", this_one: "yes", changes: "yes" };
const outgoing = (more: Partial<EmailDraft> = {}, rows: [string, string][] = []): ApprovalCard => ({
  ...card(),
  rows: [["Account", "gmail/school (kvn@ncsu.edu)"], ...rows],
  about: {
    kind: "email",
    email: {
      from: "kvn@ncsu.edu",
      to: ["priya.shah@ncsu.edu"],
      cc: [],
      subject: "Count me in",
      body: "Hi Priya, I'm in for 5pm!",
      ...more,
    },
  },
});

test("send it covers exactly the draft he saw, once", async () => {
  using f = fixture(SEND_IT);
  f.shows(DRAFT);
  f.says("send it");
  const { went } = await f.send({ card: outgoing() });
  expect(went).toBeString();
  expect(f.questions).toEqual([{ shown: DRAFT, answer: "send it", changes: [] }]);
  expect(f.line()).toBe("Sent because you asked");
  expect((await f.send({ card: outgoing() })).ruling.says).toBe("asks");
});

test.each([
  ["another word", outgoing({ body: "Hi Priya, I'm in for 6pm!" })],
  ["an added sentence", outgoing({ body: "Hi Priya, I'm in for 5pm! I'll bring snacks." })],
  ["a missing word", outgoing({ body: "Hi Priya, I'm in!" })],
  ["another subject", outgoing({ subject: "Yes" })],
  ["another recipient", outgoing({ to: ["priya.nair@unc.edu"] })],
  ["an extra cc", outgoing({ cc: ["sam@ncsu.edu"] })],
  ["a hidden bcc", outgoing({ bcc: ["sam@ncsu.edu"] })],
  ["another From address", outgoing({ from: "personal@gmail.com" })],
  ["an attachment", outgoing({}, [["Attachments", "resume.pdf"]])],
  ["another mailbox", outgoing({}, [["Mailbox", "lab@ncsu.edu"]])],
  ["an invisible character", outgoing({ body: "Hi Priya, I'm\u200b in for 5pm!" })],
])("send it doesn't cover %s", async (_, changed) => {
  using f = fixture(SEND_IT);
  f.shows(DRAFT);
  f.says("send it");
  expect((await f.send({ card: changed })).ruling.says).toBe("asks");
  expect(f.questions.filter((asked) => "shown" in (asked as object))).toEqual([]);
});

test("a change he asks for may differ, and nothing else", async () => {
  using f = fixture(SEND_IT);
  f.shows(DRAFT);
  f.says("send it, but say 3pm");
  expect((await f.send({ card: outgoing({ body: "Hi Priya, I'm in for 3pm on Friday!" }) })).ruling.says).toBe("asks");
  expect((await f.send({ card: outgoing({ body: "Hi Priya, I'm in for 3pm!" }) })).went).toBeString();
  expect(f.questions.at(-1)).toMatchObject({ changes: [{ what: "text", was: "5", now: "3" }] });
});

const send = async (f: ReturnType<typeof fixture>) => (await f.send({ card: outgoing() })).ruling.says;

test("words without send, an older draft, two drafts, an attachment or a reply to something else ask", async () => {
  using liked = fixture(SEND_IT);
  liked.shows(DRAFT);
  liked.says("looks good");
  expect(await send(liked)).toBe("asks");

  using older = fixture(SEND_IT);
  older.shows(DRAFT);
  older.says("make it shorter");
  older.shows(DRAFT.replace("for 5pm", ""));
  older.says("send it");
  expect(await send(older)).toBe("asks");

  using two = fixture(SEND_IT);
  two.shows(`${DRAFT}\n\n${DRAFT.replace("5pm", "6pm")}`);
  two.says("send it");
  expect(await send(two)).toBe("asks");

  using file = fixture(SEND_IT);
  file.shows(DRAFT);
  file.says("send it", { attachments: [{ path: "files/a.pdf" }] });
  expect(await send(file)).toBe("asks");

  using quoted = fixture(SEND_IT);
  quoted.shows(DRAFT);
  quoted.says("send it", { replyTo: { id: "older", from: "inbox", text: "another draft" } });
  expect(await send(quoted)).toBe("asks");

  using later = fixture(SEND_IT);
  later.shows(DRAFT);
  later.says("send it");
  later.says("wait");
  expect(await send(later)).toBe("asks");
});

test.each(["told", "this_one", "changes"])("send it asks when the small model isn't sure about %s", async (point) => {
  using f = fixture({ ...SEND_IT, [point]: "unsure" });
  f.shows(DRAFT);
  f.says("send it");
  expect(await send(f)).toBe("asks");
});

test("send it never covers a delete, a payment or another person's run", async () => {
  using f = fixture(SEND_IT);
  f.shows(DRAFT);
  f.says("send it");
  for (const act of [
    { kinds: ["delete"] },
    { kinds: ["pay"] },
    { origin: { type: "routine", routineId: "r" } },
  ] as const)
    expect((await f.send({ ...act, card: outgoing() } as Parameters<typeof f.send>[0])).ruling.says).not.toBe("does");
  expect(f.questions).toEqual([]);
});

const TWO = "Email Priya that I'm in and text mom that I landed safely";

test("words he meant for someone else ask, whatever the small model says", async () => {
  using f = fixture({ ...ALL_YES, quote: "Email Priya that I'm in" });
  f.says(TWO);
  expect((await f.send({ card: outgoing({ body: "Hi Priya, I landed!" }) })).ruling.says).toBe("asks");
  expect(f.questions).toHaveLength(1);
});

test("one of several requests is judged again on its own words", async () => {
  using f = fixture({ ...ALL_YES, quote: "Email Priya that I'm in" });
  f.says(TWO);
  expect((await f.send()).went).toBeString();
  expect(f.questions.map((asked) => (asked as { messages: { text: string }[] }).messages[0]!.text)).toEqual([
    TWO,
    "Email Priya that I'm in",
  ]);
});

test("while he is changing an email on its card, words in the chat never send the old version", async () => {
  using f = fixture();
  postCard(f.log, "inbox", "open", card(), { kind: "message" });
  f.log.append({ type: "card.editing", botId: "inbox", itemId: "open", on: true });
  f.says("Email Priya that I'm in");
  expect((await f.send()).ruling.says).toBe("asks");
  f.log.append({ type: "card.editing", botId: "inbox", itemId: "open", on: false });
  f.during.run = () => f.log.append({ type: "card.editing", botId: "inbox", itemId: "open", on: true });
  expect((await f.send()).went).toBeNull();
  f.during.run = undefined;
  f.log.append({ type: "card.editing", botId: "inbox", itemId: "open", on: false });
  expect((await f.send()).went).toBeString();
});

test("a request he answered by sending it to someone else is used up for the first person too", async () => {
  using f = fixture();
  f.says("Email Priya that I'm in");
  postCard(f.log, "inbox", "sent", card(), { kind: "message" });
  const email = { to: ["sam@ncsu.edu"], cc: [], subject: "Count me in", body: "Hi Sam, I'm in!" };
  closeCard(f.log, "sent", {
    status: "answered",
    why: "answer",
    by: "you",
    via: "web",
    answer: { type: "approve", email },
  });
  expect((await f.send()).ruling.says).toBe("asks");
  expect(f.questions).toEqual([]);
});
