import { expect, test } from "bun:test";
import { chatRows, lasted, openAsks, stepRows } from "./chatRows.logic.ts";
import type { AppState, BotState, CardState, ChatItem, ChatItemOf } from "./protocol.ts";
import { settled } from "./settled.logic.ts";

const T0 = new Date(2026, 11, 21, 9, 28).getTime();
const min = (n: number) => T0 + n * 60_000;
const bot = (items: ChatItem[], turn: BotState["turn"] = null): BotState => ({
  bot: { id: "research", color: "purple", blob: 0, job: "", task: "", apps: [], skills: [], createdAt: 0 },
  items,
  turn,
  harness: "claude",
  sessions: {},
});
const base = { botId: "research" };
const me = (id: string, at: number, text = id): ChatItem => ({ ...base, kind: "user", id, at, text });
const said = (id: string, at: number): ChatItem => ({ ...base, kind: "bot", id, at, text: id, harness: null });
const did = (id: string, at: number, ...titles: string[]): ChatItem => ({
  ...base,
  kind: "steps",
  id,
  at,
  open: false,
  steps: titles.map((title) => ({ kind: "tool", title })),
});
const question: ChatItemOf<"card"> = {
  ...base,
  kind: "card",
  id: "q",
  at: min(13),
  answer: null,
  card: {
    type: "question",
    prompt: "Which stand should I order?",
    options: [
      { key: "A", label: "Nulaxy C1, $24.99" },
      { key: "B", label: "None of these" },
    ],
  },
};
const closed = { status: "answered", why: "answer", by: "you", commandId: "c1" } as const;
const shape = (items: ChatItem[], turn: BotState["turn"] = null) =>
  chatRows(bot(items, turn), min(30)).rows.map((row) =>
    row.type === "worked" ? `worked ${lasted(row.ms)}` : `${row.type} ${row.id}`,
  );

test("ten minutes of steps become one line above the answer, counted from his message", () => {
  const items = [
    me("ask", min(0)),
    did("s1", min(1), "Searched Amazon"),
    me("also", min(6)),
    did("s2", min(8), "Read a review", "Read a review"),
    said("answer", min(12)),
  ];
  expect(shape(items)).toEqual(["stamp stamp-ask", "talk ask", "talk also", "worked 12 min", "talk answer"]);
  const worked = chatRows(bot(items), min(30)).rows.find((row) => row.type === "worked");
  expect(worked?.type === "worked" && stepRows(worked.steps)).toEqual([
    { title: "Searched Amazon", count: 1, at: min(1) },
    { title: "Read a review", count: 2, at: min(8) },
  ]);
});

test("messages group into runs by sender; a time starts each new day and each hour's quiet", () => {
  const items = [
    me("u1", min(-13 * 60)),
    me("u2", min(0)),
    said("b1", min(2)),
    did("s", min(2.5), "Opened a page"),
    said("b2", min(3)),
    { ...base, kind: "note", id: "n", at: min(4), text: "New routine" } as ChatItem,
    said("b3", min(5)),
    said("b4", min(70)),
  ];
  const rows = chatRows(bot(items), min(80)).rows.map((row) =>
    row.type === "stamp"
      ? `${row.stamp.day} ${row.stamp.time}`
      : row.type === "talk"
        ? [row.id, row.first && "first", row.last && "last"].filter(Boolean).join(" ")
        : row.id,
  );
  expect(rows).toEqual([
    "Yesterday 8:28 PM",
    "u1 first last",
    "Today 9:28 AM",
    "u2 first last",
    "b1 first",
    "b2 last",
    "n",
    "b3 first last",
    "Today 10:38 AM",
    "b4 first last",
  ]);
});

test("quick answers get no worked line", () => {
  expect(shape([me("ask", min(0)), did("s", min(0), "Read a file"), said("a", T0 + 20_000)])).toEqual([
    "stamp stamp-ask",
    "talk ask",
    "talk a",
  ]);
});

test("steps of the running turn stay out of the record until the bot answers", () => {
  const items = [me("ask", min(0)), did("s", min(2), "Read a review")];
  const { rows, working } = chatRows(bot(items, { id: "t", harness: "claude", startedAt: T0 }), min(9));
  expect(rows.map((row) => row.type)).toEqual(["stamp", "talk"]);
  expect(working.map((step) => step.title)).toEqual(["Read a review"]);
});

test("an open card is not a row, and an answered one folds where he answered, without the echo of his pick", () => {
  expect(shape([said("a", min(12)), question, me("later", min(14))])).toEqual([
    "stamp stamp-a",
    "talk a",
    "talk later",
  ]);
  const answered = {
    ...question,
    answer: { type: "option", key: "A" },
    closed: { ...closed, at: min(20) },
  } as const;
  const echo = { ...me("echo", min(20), "A. Nulaxy C1, $24.99"), privateToChat: true } as ChatItem;
  const items = [said("a", min(12)), answered, me("later", min(14)), said("b", min(15)), echo, said("c", min(21))];
  expect(shape(items)).toEqual(["stamp stamp-a", "talk a", "talk later", "talk b", "settled q", "talk c"]);
  expect(settled(answered, "research")).toEqual({
    tone: "yes",
    asked: "Which stand should I order?",
    text: "Nulaxy C1, $24.99",
  });
});

test("cards from before cards kept a record still read right", () => {
  const picked = { ...question, answer: { type: "option", key: "B" } } as const;
  expect(shape([picked])).toEqual(["stamp stamp-q", "settled q"]);
  expect(settled(picked, "research")?.text).toBe("None of these");
  const unknown = { ...question, answer: { type: "dismissed" } } as const;
  expect(shape([unknown])).toEqual([]);
  expect(settled(unknown, "research")).toBeNull();
});

test("a card that closed without his answer says why, and a replaced one leaves", () => {
  const gone = (status: "expired" | "withdrawn" | "superseded", why: "timeout" | "withdrawn" | "newer-copy") =>
    ({
      ...question,
      answer: { type: "dismissed" },
      closed: { at: min(20), status, why, by: "chitti", commandId: null },
    }) as const;
  expect(settled(gone("expired", "timeout"), "research")).toMatchObject({
    tone: "late",
    text: "No answer in time, so research left it",
  });
  expect(settled(gone("withdrawn", "withdrawn"), "research")?.text).toBe("research stopped asking");
  expect(shape([gone("superseded", "newer-copy")])).toEqual([]);
});

test("cards he answered with one tap fold into one line", () => {
  const send = (id: string): ChatItemOf<"card"> => ({
    ...question,
    id,
    card: { type: "approval", action: "send", title: id, rows: [], confirm: "Send", decline: "Not now" },
    answer: { type: "approve" },
    closed: { ...closed, at: min(20) },
  });
  const { rows } = chatRows(bot([send("maya"), send("jordan")]), min(30));
  expect(rows.map((row) => (row.type === "settled" ? row.items.map((item) => item.id) : row.type))).toEqual([
    "stamp",
    ["maya", "jordan"],
  ]);
});

test("open cards come oldest first, and the same kind of approval on one site is one list without payments", () => {
  const card = (id: string, postedSeq: number, action: "send" | "pay"): CardState => ({
    id,
    botId: "research",
    type: "approval",
    card: {
      type: "approval",
      action,
      site: "https://mail.google.com",
      title: id,
      rows: [],
      confirm: "Send",
      decline: "Not now",
    },
    postedSeq,
    turnId: null,
    waiter: { kind: "message" },
    heldBy: null,
    status: "open",
    closedSeq: null,
    closedAt: null,
    close: null,
  });
  const cards = [card("maya", 1, "send"), card("domain", 2, "pay"), card("jordan", 3, "send")];
  const state = { cards: Object.fromEntries(cards.map((c) => [c.id, c])) } as unknown as AppState;
  expect(openAsks(state, "research").map((ask) => ask.cards.map((c) => c.id))).toEqual([
    ["domain"],
    ["maya", "jordan"],
  ]);
});
