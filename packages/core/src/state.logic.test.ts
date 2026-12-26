import { expect, test } from "bun:test";
import { voiceSession } from "./call.logic.ts";
import { supersededBy } from "./cards.logic.ts";
import { activity, firstUnread, handoffLine, receipt } from "./chat.logic.ts";
import { chatRows } from "./chatRows.logic.ts";
import { accountLabel } from "./connections.logic.ts";
import type { Bot, Card, ChittiEvent, EventBody } from "./protocol.ts";
import { applyEvent, botRows, emptyState, ITEMS_KEPT, summarize } from "./state.logic.ts";
import { appRule, saved, siteRule } from "./testRules.ts";

const bot: Bot = {
  id: "inbox",
  color: "orange",
  blob: 2,
  job: "Keeps Gmail tidy.",
  task: "",
  apps: [],
  skills: [],
  createdAt: 1,
};

function replay(bodies: EventBody[]) {
  return bodies.reduce(
    (s, body, i) => applyEvent(s, { ...body, seq: i + 1, at: 1000 * (i + 1) } as ChittiEvent),
    emptyState(),
  );
}

test("steps written before per-step timestamps keep the time they first appeared on replay", () => {
  const first = { kind: "command", title: "Read the assignment" } as const;
  const second = { kind: "browse", title: "Used Chrome" } as const;
  const state = replay([
    { type: "bot.created", bot },
    { type: "item.added", item: { kind: "steps", id: "work", botId: "inbox", at: 2000, steps: [first], open: true } },
    { type: "steps.updated", botId: "inbox", itemId: "work", steps: [first, second], open: true },
    { type: "steps.updated", botId: "inbox", itemId: "work", steps: [first, second], open: false },
  ]);
  expect(state.bots.inbox?.items[0]).toMatchObject({
    open: false,
    steps: [
      { ...first, at: 2000 },
      { ...second, at: 3000 },
    ],
  });
});

test("an unanswered question makes the bot need you, and answering it clears that", () => {
  const card: Card = {
    type: "question",
    prompt: "Unsubscribe from which?",
    options: [
      { key: "A", label: "Medium" },
      { key: "B", label: "LinkedIn" },
    ],
  };
  const asked = replay([
    { type: "bot.created", bot },
    { type: "item.added", item: { kind: "card", id: "c1", botId: "inbox", at: 2000, card, answer: null } },
  ]);
  expect(summarize(asked.bots.inbox!)).toEqual({
    id: "inbox",
    name: "inbox",
    status: "need",
    line: "Unsubscribe from which?",
    statusAt: 2000,
  });

  const answered = applyEvent(asked, {
    type: "card.answered",
    botId: "inbox",
    itemId: "c1",
    answer: { type: "option", key: "A" },
    seq: 3,
    at: 3000,
  });
  expect(summarize(answered.bots.inbox!).status).toBe("done");
});

test("a running turn shows its latest step as the status line", () => {
  const s = replay([
    { type: "bot.created", bot },
    { type: "turn.started", botId: "inbox", turnId: "t1", harness: "claude" },
    {
      type: "item.added",
      item: {
        kind: "steps",
        id: "s1",
        botId: "inbox",
        at: 2500,
        steps: [{ kind: "search", title: "Searched Gmail" }],
        open: true,
      },
    },
  ]);
  expect(summarize(s.bots.inbox!)).toMatchObject({ status: "work", line: "Searched Gmail…" });
  const ended = applyEvent(s, {
    type: "turn.ended",
    botId: "inbox",
    turnId: "t1",
    status: "completed",
    seq: 4,
    at: 4000,
  });
  expect(summarize(ended.bots.inbox!).status).toBe("done");
});

test("replaying an event twice changes nothing", () => {
  const once = replay([{ type: "bot.created", bot }]);
  const again = applyEvent(once, { type: "bot.deleted", botId: "inbox", seq: 1, at: 5 });
  expect(again.bots.inbox).toBeDefined();
});

test("a bot watching a page says what it's looking at", () => {
  const s = replay([
    { type: "bot.created", bot },
    { type: "turn.started", botId: "inbox", turnId: "t1", harness: "codex" },
    {
      type: "item.added",
      item: {
        kind: "card",
        id: "w",
        botId: "inbox",
        at: 2500,
        answer: null,
        card: { type: "watch", note: "Reading reviews for the Nulaxy C1 now.", screen: "tab", target: null },
      },
    },
  ]);
  expect(summarize(s.bots.inbox!)).toMatchObject({ status: "work", line: "Reading reviews for the Nulaxy C1 now." });
});

const said = (id: string, text: string, at: number): EventBody => ({
  type: "item.added",
  item: { kind: "bot", id, botId: "inbox", at, text, harness: "claude" },
});
const reacted = (itemId: string, by: string, emoji: string | null): EventBody => ({
  type: "reaction.set",
  botId: "inbox",
  itemId,
  by,
  emoji,
});
const itemOf = (s: ReturnType<typeof replay>, id: string) => s.bots.inbox!.items.find((i) => i.id === id);

test("a reaction sits on the message, and setting none takes it back", () => {
  const s = replay([
    { type: "bot.created", bot },
    said("m1", "Archived 40 newsletters.", 2000),
    reacted("m1", "you", "👍"),
  ]);
  expect(itemOf(s, "m1")).toMatchObject({ reactions: [{ by: "you", emoji: "👍", at: 3000 }] });
  const undone = applyEvent(s, { ...reacted("m1", "you", null), seq: 4, at: 4000 } as ChittiEvent);
  expect(itemOf(undone, "m1")).toMatchObject({ reactions: [] });
});

test("each reactor has one reaction per message; a new one replaces theirs and others stack", () => {
  const s = replay([
    { type: "bot.created", bot },
    { type: "item.added", item: { kind: "user", id: "u1", botId: "inbox", at: 2000, text: "Clean up promos" } },
    reacted("u1", "inbox", "👍"),
    reacted("u1", "you", "❤️"),
    reacted("u1", "inbox", "‼️"),
  ]);
  expect(itemOf(s, "u1")).toMatchObject({
    reactions: [
      { by: "you", emoji: "❤️", at: 4000 },
      { by: "inbox", emoji: "‼️", at: 5000 },
    ],
  });
});

test("a reaction to a message that was trimmed away changes nothing", () => {
  const s = replay([{ type: "bot.created", bot }, said("m1", "Done.", 2000), reacted("gone", "you", "👍")]);
  expect(s.bots.inbox!.items).toEqual([
    { kind: "bot", id: "m1", botId: "inbox", at: 2000, text: "Done.", harness: "claude" },
  ]);
  expect(s.seq).toBe(3);
});

test("a reply keeps its quote after the original is trimmed out of the chat", () => {
  const filler = Array.from({ length: 299 }, (_, i) => said(`f${i}`, `line ${i}`, 3000 + i));
  const kept = replay([
    { type: "bot.created", bot },
    said("m1", "Your Amazon order ships Tuesday.", 2000),
    ...filler,
    {
      type: "item.added",
      item: {
        kind: "user",
        id: "u1",
        botId: "inbox",
        at: 9000,
        text: "Can you move it to Monday?",
        replyTo: { id: "m1", from: "inbox", text: "Your Amazon order ships Tuesday." },
      },
    },
  ]);
  expect(itemOf(kept, "m1")).toBeUndefined();
  expect(itemOf(kept, "u1")).toMatchObject({
    text: "Can you move it to Monday?",
    replyTo: { id: "m1", from: "inbox", text: "Your Amazon order ships Tuesday." },
  });
});

test("starting a turn marks when the bot last heard from him", () => {
  const s = replay([
    { type: "bot.created", bot },
    { type: "turn.started", botId: "inbox", turnId: "t1", harness: "codex" },
  ]);
  expect(s.bots.inbox!.heardAt).toBe(2000);
});

const sweep = {
  id: "r1",
  botId: "inbox",
  title: "Weekly sweep",
  prompt: "Archive promos.",
  schedule: { kind: "weekly" as const, time: "09:00", days: [1] },
  enabled: true,
  createdAt: 1,
  lastRunAt: null,
};
const botSaid = (id: string, text: string): EventBody => ({
  type: "item.added",
  item: { kind: "bot", id, botId: "inbox", at: 0, text, harness: "claude" },
});

test("a routine adds no grey lines; the first reply after it runs carries its title, later replies don't", () => {
  const s = replay([
    { type: "bot.created", bot },
    { type: "routine.added", routine: sweep },
    { type: "routine.ran", routineId: "r1" },
    { type: "turn.started", botId: "inbox", turnId: "t1", harness: "claude" },
    botSaid("b1", "Archived 14 promos."),
    botSaid("b2", "Anything else?"),
    { type: "turn.ended", botId: "inbox", turnId: "t1", status: "completed" },
    { type: "routine.removed", routineId: "r1" },
  ]);
  expect(s.bots.inbox!.items.map((i) => [i.kind, i.kind === "bot" ? (i.routine ?? null) : null])).toEqual([
    ["bot", "Weekly sweep"],
    ["bot", null],
  ]);
  expect(summarize(s.bots.inbox!).line).toBe("Anything else?");
});

test("a routine turn that ends without a reply doesn't label the next one", () => {
  const s = replay([
    { type: "bot.created", bot },
    { type: "routine.added", routine: sweep },
    { type: "routine.ran", routineId: "r1" },
    { type: "turn.started", botId: "inbox", turnId: "t1", harness: "claude" },
    { type: "turn.ended", botId: "inbox", turnId: "t1", status: "completed" },
    botSaid("b1", "Hi."),
  ]);
  expect(s.bots.inbox!.items).toMatchObject([{ kind: "bot", text: "Hi." }]);
  expect(s.bots.inbox!.items[0]).not.toHaveProperty("routine");
});

test("a routine that runs during a turn labels the next reply, even after that turn ends", () => {
  const s = replay([
    { type: "bot.created", bot },
    { type: "routine.added", routine: sweep },
    { type: "turn.started", botId: "inbox", turnId: "t1", harness: "claude" },
    { type: "routine.ran", routineId: "r1" },
    { type: "turn.ended", botId: "inbox", turnId: "t1", status: "completed" },
    { type: "turn.started", botId: "inbox", turnId: "t2", harness: "claude" },
    botSaid("b1", "Archived 14 promos."),
  ]);
  expect(s.bots.inbox!.items).toMatchObject([{ kind: "bot", routine: "Weekly sweep" }]);
});

test("what a bot hasn't heard yet, and a Stop, stay in its state until the runner clears them", () => {
  const before: EventBody[] = [
    { type: "bot.created", bot },
    { type: "turn.started", botId: "inbox", turnId: "t1", harness: "claude" },
    { type: "turn.stopped", botId: "inbox", turnId: "t1" },
    { type: "queue.changed", botId: "inbox", queue: [{ text: "pay the fee", itemId: "m1", images: [] }] },
    { type: "cutoff.changed", botId: "inbox", tasks: ["list what's due"] },
    { type: "reports.changed", botId: "inbox", reports: ["[Sol] Done."] },
  ];
  expect(replay(before).bots.inbox).toMatchObject({
    turn: { id: "t1", stopped: true },
    queue: [{ text: "pay the fee", itemId: "m1", images: [] }],
    cutOff: ["list what's due"],
    reports: ["[Sol] Done."],
  });
  const s = replay([
    ...before,
    { type: "turn.started", botId: "inbox", turnId: "t1", harness: "claude" },
    { type: "queue.changed", botId: "inbox", queue: [] },
    { type: "cutoff.changed", botId: "inbox", tasks: [] },
    { type: "reports.changed", botId: "inbox", reports: [] },
  ]).bots.inbox!;
  expect(s.turn?.stopped).toBeUndefined();
  expect([s.queue, s.cutOff, s.reports]).toEqual([undefined, undefined, undefined]);
});

const webAssign: Card = {
  type: "question",
  prompt: "WebAssign: what next?",
  options: [
    { key: "A", label: "I'll sign in on the live screen" },
    { key: "B", label: "Try NC State sign-in instead" },
  ],
};
const tile: Card = { type: "watch", screen: "tab", target: null, note: "Browsing in its own Chrome" };
const cardAt = (id: string, at: number, card: Card): EventBody => ({
  type: "item.added",
  item: { kind: "card", id, botId: "inbox", at, card, answer: null },
});
const saidAt = (id: string, at: number, text: string): EventBody => ({
  type: "item.added",
  item: { kind: "user", id, botId: "inbox", at, text },
});

test("lines older versions wrote that Chitti no longer shows stay out of the chat; other lines still show", () => {
  const note = (id: string, text: string): EventBody => ({
    type: "item.added",
    item: { kind: "note", id, botId: "inbox", at: 2000, text },
  });
  const yours = (id: string, title: string): EventBody => ({
    type: "item.added",
    item: { kind: "steps", id, botId: "inbox", at: 2000, steps: [{ kind: "you", title }], open: false },
  });
  const s = replay([
    { type: "bot.created", bot },
    note("n1", "Remembered: He wants dentist visits on Saturday mornings."),
    note("n2", "Updated memory: His dentist is Dr. Patel."),
    note("n3", 'New routine "Weekly sweep"'),
    note("n4", 'Ran routine "Weekly sweep"'),
    note("n5", 'Removed routine "Weekly sweep"'),
    yours("y1", "Paused while you have the Mac"),
    yours("y2", "Waiting for school to finish with the Mac's apps"),
    yours("y3", "You signed in to brightsmiles.com and saved it to 1Password"),
    yours("y4", "You entered the code"),
    yours("y5", "You had the Mac for 2:10, then gave it back"),
    yours("y6", "You handled it on your side"),
    yours("y8", "You let school use it once"),
    yours("y9", "You approved merging PR #42"),
    note("n6", "Chitti restarted for an update; picking up where it left off."),
    yours("y7", "You approved $48.00 to Bright Smiles Dental"),
    { type: "item.added", item: { kind: "steps", id: "w1", botId: "inbox", at: 2000, steps: [], open: true } },
  ]);
  expect(s.bots.inbox!.items.map((i) => i.id)).toEqual(["n6", "y7", "w1"]);
});

test("a question he answers by writing in the chat has ended, so the bot stops needing him for it", () => {
  const asked = replay([{ type: "bot.created", bot }, cardAt("q1", 2000, webAssign)]);
  expect(asked.cards.q1?.status).toBe("open");
  expect(summarize(asked.bots.inbox!)).toMatchObject({ status: "need", line: "WebAssign: what next?" });

  const wrote = replay([
    { type: "bot.created", bot },
    cardAt("q1", 2000, webAssign),
    saidAt("u1", 3000, "is ther no way for you to let me do the form agian ?"),
    {
      type: "card.closed",
      botId: "inbox",
      itemId: "q1",
      close: { status: "answered", why: "typed", by: "you", via: "web", commandId: "chat-1" },
    },
  ]);
  expect(wrote.cards.q1?.status).toBe("answered");
  expect(summarize(wrote.bots.inbox!).status).toBe("done");
});

test("tapping an option on a newer question leaves an older open question alone", () => {
  const slot: Card = {
    type: "question",
    prompt: "Which OIS slot?",
    options: [
      { key: "A", label: "Friday" },
      { key: "B", label: "Monday" },
    ],
  };
  const s = replay([
    { type: "bot.created", bot },
    cardAt("q1", 2000, webAssign),
    cardAt("q2", 3000, slot),
    { type: "card.answered", botId: "inbox", itemId: "q2", answer: { type: "option", key: "B" } },
    saidAt("u1", 5000, "B. Monday"),
  ]);
  expect(
    Object.values(s.cards)
      .filter((card) => card.status === "open")
      .map((card) => card.id),
  ).toEqual(["q1"]);
  expect(summarize(s.bots.inbox!)).toMatchObject({ status: "need", line: "WebAssign: what next?" });
});

test("a live browser tile ends with its turn, and a closed tile no longer names the next turn's status", () => {
  const browsing = replay([
    { type: "bot.created", bot },
    { type: "turn.started", botId: "inbox", turnId: "t1", harness: "claude" },
    cardAt("w1", 2500, tile),
  ]);
  expect(browsing.cards.w1).toMatchObject({ status: "open", turnId: "t1" });
  expect(summarize(browsing.bots.inbox!).line).toBe("Browsing in its own Chrome");

  const nextTurn = replay([
    { type: "bot.created", bot },
    { type: "turn.started", botId: "inbox", turnId: "t1", harness: "claude" },
    cardAt("w1", 2500, tile),
    { type: "turn.ended", botId: "inbox", turnId: "t1", status: "completed" },
    { type: "turn.started", botId: "inbox", turnId: "t2", harness: "claude" },
  ]);
  const closed = applyEvent(nextTurn, {
    type: "card.closed",
    botId: "inbox",
    itemId: "w1",
    close: { status: "withdrawn", why: "turn-ended", by: "chitti", via: "chitti", commandId: "turn-ended:w1" },
    seq: 6,
    at: 6000,
  });
  expect(summarize(closed.bots.inbox!)).toMatchObject({ status: "work", line: "Working…" });
});

const marini = (title = "Reply to Ms. Marini with your semester plan?"): Card => ({
  type: "approval",
  action: "send",
  title,
  rows: [],
  confirm: "Send",
  decline: "Not now",
});

test("a card that asks the same thing again replaces the older one, so only the newest still needs him", () => {
  const reasked = replay([
    { type: "bot.created", bot },
    cardAt("a1", 2000, marini()),
    saidAt("u1", 3000, "remove the line about the tab"),
    cardAt("a2", 4000, marini()),
    saidAt("u2", 5000, "incldue hte link"),
  ]);
  const card = marini("Reply to Ms. Marini  with your semester plan? ");
  const waiter = { kind: "message" } as const;
  const supersedes = supersededBy(reasked, "inbox", card, waiter);
  expect(supersedes).toEqual(["a1", "a2"]);
  const posted = applyEvent(reasked, {
    type: "item.added",
    seq: 6,
    at: 6000,
    item: { kind: "card", id: "a3", botId: "inbox", at: 6000, card, answer: null, waiter, supersedes },
  });
  expect(posted.cards.a1).toMatchObject({ status: "superseded", closedSeq: 6, close: { supersededBy: "a3" } });
  expect(posted.cards.a2).toMatchObject({ status: "superseded", closedSeq: 6, close: { supersededBy: "a3" } });

  const approved = applyEvent(posted, {
    type: "card.answered",
    botId: "inbox",
    itemId: "a3",
    answer: { type: "approve" },
    seq: 7,
    at: 7000,
  });
  expect(Object.values(approved.cards).some((card) => card.status === "open")).toBe(false);
});

test("different asks, cards a tool waits on and display-only cards are never replaced by a newer copy", () => {
  const duo: Card = { type: "blocked", reason: "Duo check", screen: "tab", target: null };
  const shown: Card = {
    type: "dynamic",
    title: "Grades",
    blocks: [{ type: "text", text: "A in CSC 230" }],
    submit: "Send",
    dismiss: "Close",
  };
  const waiting = (id: string, at: number, card: Card): EventBody => ({
    type: "item.added",
    item: { kind: "card", id, botId: "inbox", at, card, answer: null, waits: true },
  });
  const s = replay([
    { type: "bot.created", bot },
    cardAt("smith", 2000, marini("Email Smith that you're sick for Midterm 2?")),
    cardAt("sturgill", 2100, marini("Email Sturgill that you're sick for CSC 230 today?")),
    waiting("gate1", 2200, marini("Let school write to Gmail?")),
    waiting("gate2", 2300, marini("Let school write to Gmail?")),
    cardAt("g1", 2400, shown),
    cardAt("g2", 2500, shown),
    waiting("duo1", 2600, duo),
    waiting("duo2", 2700, duo),
  ]);
  expect(supersededBy(s, "inbox", marini("Let school write to Gmail?"), { kind: "message" })).toEqual([]);
  expect(supersededBy(s, "inbox", marini(), { kind: "message" })).toEqual([]);
  expect(supersededBy(s, "inbox", shown, { kind: "none" })).toEqual([]);
  expect(supersededBy(s, "inbox", duo, { kind: "tool", tool: "need_you", turnId: null })).toEqual([]);
  expect(Object.keys(s.cards)).toEqual(["smith", "sturgill", "gate1", "gate2", "duo1", "duo2"]);
});

test("a handoff puts one line in each chat that turns from talking to talked when the answer comes back", () => {
  const errands: Bot = { ...bot, id: "errands", name: "Errands" };
  const school: Bot = { ...bot, id: "school" };
  const asking: EventBody[] = [
    { type: "bot.created", bot: errands },
    { type: "bot.created", bot: school },
    { type: "handoff.asked", handoff: { id: "h1", from: "errands", to: "school", task: "Class times this week?" } },
  ];
  const open = replay(asking);
  expect(open.bots.errands!.items).toEqual([
    {
      kind: "note",
      id: "note-3",
      botId: "errands",
      at: 3000,
      text: "Asked school: Class times this week?",
      handoff: { id: "h1", with: "school", name: "school", role: "asked", answered: false },
    },
  ]);
  expect(open.bots.school!.items).toEqual([
    {
      kind: "note",
      id: "note-3",
      botId: "school",
      at: 3000,
      text: "Errands asked: Class times this week?",
      handoff: { id: "h1", with: "errands", name: "Errands", role: "helped", answered: false },
    },
  ]);
  expect(summarize(open.bots.errands!)).toEqual({
    id: "errands",
    name: "Errands",
    status: "work",
    line: "Talking to school…",
    statusAt: 3000,
  });
  expect(activity(open.bots.errands!, false)).toBe("Talking to school…");

  const done = replay([...asking, { type: "handoff.answered", handoffId: "h1", text: "Mon/Wed/Fri 9 to 11:50" }]);
  expect(done.bots.errands!.items).toEqual([
    {
      kind: "note",
      id: "note-3",
      botId: "errands",
      at: 3000,
      text: "school answered: Mon/Wed/Fri 9 to 11:50",
      handoff: { id: "h1", with: "school", name: "school", role: "asked", answered: true },
    },
  ]);
  expect(done.bots.school!.items.map((i) => i.kind === "note" && [i.text, i.handoff?.answered])).toEqual([
    ["Answered Errands", true],
  ]);
  expect(summarize(done.bots.errands!).status).toBe("done");
  expect(activity(done.bots.errands!, false)).toBeNull();
});

test("a handoff closed without an answer reads didn't answer in both chats and stops counting as open", () => {
  const errands: Bot = { ...bot, id: "errands", name: "Errands" };
  const asking: EventBody[] = [
    { type: "bot.created", bot: errands },
    { type: "bot.created", bot: { ...bot, id: "school" } },
    { type: "handoff.asked", handoff: { id: "h1", from: "errands", to: "school", task: "Class times this week?" } },
    { type: "handoff.nudged", handoffId: "h1" },
  ];
  const nudged = replay(asking);
  expect(nudged.handoffs.h1).toMatchObject({ nudgedAt: 4000, closed: null });
  expect(summarize(nudged.bots.errands!).line).toBe("Talking to school…");

  const closed = replay([...asking, { type: "handoff.closed", handoffId: "h1", reason: "unanswered" }]);
  expect(closed.handoffs.h1).toMatchObject({ answer: null, closed: "unanswered", closedAt: 5000 });
  const [asked] = closed.bots.errands!.items;
  expect(asked).toEqual({
    kind: "note",
    id: "note-3",
    botId: "errands",
    at: 3000,
    text: "school didn't answer: Class times this week?",
    handoff: { id: "h1", with: "school", name: "school", role: "asked", answered: false, closed: "unanswered" },
  });
  expect(closed.bots.school!.items.map((i) => i.kind === "note" && [i.text, i.handoff?.closed])).toEqual([
    ["Didn't answer Errands", "unanswered"],
  ]);
  expect(summarize(closed.bots.errands!).status).toBe("done");
  expect(activity(closed.bots.errands!, false)).toBeNull();
  if (asked?.kind !== "note" || !asked.handoff) throw new Error("no handoff note");
  expect(handoffLine(asked.handoff, "school")).toEqual({
    lead: "",
    tail: "didn't answer",
    live: false,
    wait: "school didn't answer, even after a reminder",
  });

  const twice = replay([
    ...asking,
    { type: "handoff.closed", handoffId: "h1", reason: "stopped" },
    { type: "handoff.closed", handoffId: "h1", reason: "unanswered" },
  ]);
  expect(twice.handoffs.h1).toMatchObject({ closed: "stopped", closedAt: 5000 });
});

test("a bot working on another bot's question says who it's helping", () => {
  const helping = replay([
    { type: "bot.created", bot: { ...bot, id: "errands" } },
    { type: "bot.created", bot: { ...bot, id: "school" } },
    { type: "handoff.asked", handoff: { id: "h1", from: "errands", to: "school", task: "Class times?" } },
    { type: "turn.started", botId: "school", turnId: "t1", harness: "claude" },
  ]);
  expect(summarize(helping.bots.school!)).toMatchObject({ status: "work", line: "Helping errands…" });
});

test("what he and the bot say in an assistant session shows as one voice card; calls stay calls", () => {
  const session: EventBody[] = [
    { type: "bot.created", bot },
    { type: "call.started", botId: "inbox", callId: "v1", from: "you", reason: null, assistant: true },
    { type: "call.answered", botId: "inbox", callId: "v1" },
    { type: "call.said", botId: "inbox", callId: "v1", role: "you", text: "What's seven times eight?" },
    { type: "call.said", botId: "inbox", callId: "v1", role: "bot", text: "Fifty-six." },
    { type: "call.said", botId: "inbox", callId: "v1", role: "you", text: "(typed) thanks", typed: true },
    { type: "call.ended", botId: "inbox", callId: "v1", status: "ended" },
  ];
  const voice = replay(session).bots.inbox!;
  expect(voice.items.filter((i) => i.kind !== "call")).toEqual([
    { kind: "user", id: "0-v1", botId: "inbox", at: 4000, text: "What's seven times eight?", spoken: true },
    { kind: "bot", id: "1-v1", botId: "inbox", at: 5000, text: "Fifty-six.", harness: "codex", spoken: true },
  ]);
  expect(chatRows(voice, 10_000).rows.map((row) => row.type)).toEqual(["stamp", "item"]);
  const record = voice.items.find((i) => i.kind === "call");
  if (record?.kind !== "call") throw new Error("no voice record");
  expect(voiceSession(record)).toEqual({
    lines: [
      { role: "you", text: "What's seven times eight?", at: 4000 },
      { role: "bot", text: "Fifty-six.", at: 5000 },
    ],
    live: false,
    asked: "What's seven times eight?",
    answer: "Fifty-six.",
  });
  expect(receipt(voice)).toBeNull();
  expect(firstUnread(voice.items, 1)).toBeNull();

  const call = replay(session.map((e) => (e.type === "call.started" ? { ...e, assistant: undefined } : e))).bots.inbox!;
  expect(call.items.map((i) => i.kind)).toEqual(["call"]);
});

test("a long assistant session keeps its own record while old messages roll off", () => {
  const lines: EventBody[] = Array.from({ length: ITEMS_KEPT + 20 }, (_, i) => ({
    type: "call.said",
    botId: "inbox",
    callId: "v1",
    role: i % 2 ? "bot" : "you",
    text: `line ${i}`,
  }));
  const s = replay([
    { type: "bot.created", bot },
    { type: "call.started", botId: "inbox", callId: "v1", from: "you", reason: null, assistant: true },
    { type: "call.answered", botId: "inbox", callId: "v1" },
    ...lines,
  ]).bots.inbox!;
  expect(s.items).toHaveLength(ITEMS_KEPT);
  expect(s.items[0]).toMatchObject({ kind: "call", id: "v1", status: "live" });
  expect(s.items.at(-1)).toMatchObject({ kind: "bot", text: `line ${ITEMS_KEPT + 19}`, spoken: true });
});

test("a bot recreated under the same name inherits neither its rules, its logins nor tracked projects", () => {
  const state = replay([
    { type: "bot.created", bot },
    { type: "login.access", botId: "inbox", login: "fixture", access: "allow" },
    { type: "login.access", botId: "inbox2", login: "fixture", access: "never" },
    saved(siteRule("own", "inbox", "https://jobs.lever.co", "submit")),
    saved(appRule("gmail", "send", "never")),
    {
      type: "t3.thread",
      thread: {
        id: "thread-1",
        botId: "inbox",
        project: "atlas",
        title: "Read the project",
        status: "running",
        waiting: false,
        pr: null,
        updatedAt: "2026-12-12T00:00:00Z",
      },
    },
    { type: "bot.deleted", botId: "inbox" },
    { type: "bot.created", bot },
  ]);
  expect(state.loginAccess).toEqual({ "inbox2:fixture": "never" });
  expect(Object.keys(state.rules)).toEqual(["gmail:send"]);
  expect(state.t3Threads).toEqual({});
});

test("a rule replaces an earlier one for the same bot, place and kind, and removal drops only that rule", () => {
  const site = "https://boards.greenhouse.io";
  const again = siteRule("again", "inbox", site, "submit");
  const state = replay([
    { type: "bot.created", bot },
    saved(siteRule("first", "inbox", site, "submit")),
    saved(siteRule("send", "inbox", site, "send")),
    saved(again),
    { type: "rule.removed", ruleId: "send" },
    saved(siteRule("gone", "gone", site, "submit")),
  ]);
  expect(state.rules).toEqual({ again });
});

test("his name for an account stays until he clears it or removes the account", () => {
  const named = { type: "account.named", app: "gmail", account: "main-2", label: "School", at: 1 } as const;
  const state = applyEvent(emptyState(), { ...named, seq: 1 });
  expect(accountLabel(state, "gmail", "main-2")).toBe("School");
  expect(accountLabel(state, "gmail", "main")).toBeNull();
  expect(accountLabel(state, "gmail", "personal")).toBe("personal");
  expect(applyEvent(state, { ...named, label: null, seq: 2 }).accountLabels).toEqual({});
  const removed = { type: "account.removed", app: "gmail", account: "main-2", seq: 2, at: 2 } as const;
  expect(applyEvent(state, removed).accountLabels).toEqual({});
});

test("a bot watching all his T3 threads keeps that until it stops, gets no card per thread, and loses it when deleted", () => {
  const his = (id: string, watched: "thread" | "all") => ({
    type: "t3.thread" as const,
    thread: {
      id,
      botId: "inbox",
      his: true as const,
      project: "chitti",
      title: id,
      status: "running",
      waiting: false,
      pr: null,
      updatedAt: "2026-12-25T00:00:00Z",
      watched,
    },
  });
  const notes = (s: ReturnType<typeof replay>) => s.bots.inbox!.items.filter((i) => i.kind === "note").length;
  const watching = replay([
    { type: "bot.created", bot },
    { type: "t3.watch", botId: "inbox", on: true },
    his("a", "all"),
  ]);
  expect(Object.keys(watching.t3Watch ?? {})).toEqual(["inbox"]);
  expect(notes(watching)).toBe(0);
  expect(notes(replay([{ type: "bot.created", bot }, his("b", "thread")]))).toBe(1);
  const stopped = replay([
    { type: "bot.created", bot },
    { type: "t3.watch", botId: "inbox", on: true },
    { type: "t3.watch", botId: "inbox", on: false },
  ]);
  expect(stopped.t3Watch).toEqual({});
  const gone = replay([
    { type: "bot.created", bot },
    { type: "t3.watch", botId: "inbox", on: true },
    { type: "bot.deleted", botId: "inbox" },
  ]);
  expect(gone.t3Watch).toEqual({});
  expect(
    replay([
      { type: "bot.created", bot },
      { type: "bot.deleted", botId: "inbox" },
    ]).t3Watch,
  ).toBeUndefined();
});

test("an event from one bot remakes that bot's row and keeps the others", () => {
  const before = replay([
    { type: "bot.created", bot },
    { type: "bot.created", bot: { ...bot, id: "school", createdAt: 2 } },
  ]);
  const after = applyEvent(before, {
    seq: 3,
    at: 3000,
    type: "item.added",
    item: { kind: "bot", id: "said", botId: "inbox", at: 3000, text: "Inbox is clear.", harness: null },
  });
  const row = (state: typeof before, id: string) => botRows(state).find((made) => made.id === id)!;
  expect(row(after, "school")).toBe(row(before, "school"));
  expect(row(before, "inbox").line).toBe("Keeps Gmail tidy.");
  expect(row(after, "inbox").line).toBe("Inbox is clear.");
  expect(row(after, "inbox").state).toBe(after.bots.inbox!);
  expect(botRows(after).map(({ id }) => id)).toEqual(["inbox", "school"]);
});
