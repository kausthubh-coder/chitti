import { expect, test } from "bun:test";
import { firstUnread } from "./chat.logic.ts";
import { chatRows, openAsks, sameDid, stepRows } from "./chatRows.logic.ts";
import type { AppState, BotState, CardState, ChatItem, ChatItemOf } from "./protocol.ts";
import { askedText, settled } from "./settled.logic.ts";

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
  chatRows(bot(items, turn), min(30)).rows.map((row) => `${row.type} ${row.id}`);

test("ten minutes of steps leave no row and open from the answer they led to", () => {
  const items = [
    me("ask", min(0)),
    did("s1", min(1), "Searched Amazon"),
    me("also", min(6)),
    did("s2", min(8), "Read a review", "Read a review"),
    said("answer", min(12)),
  ];
  expect(shape(items)).toEqual(["stamp stamp-ask", "talk ask", "talk also", "talk answer"]);
  const answer = chatRows(bot(items), min(30)).rows.at(-1);
  expect(answer?.type === "talk" && stepRows(answer.did!.steps)).toEqual([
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

test("quick answers get no extra row", () => {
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
  expect(working.steps.map((step) => step.title)).toEqual(["Read a review"]);
});

test("an open card is not a row, and an answered one reads as a question and his reply where he answered, without the echo of his pick", () => {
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
  expect(shape(items)).toEqual([
    "stamp stamp-a",
    "talk a",
    "talk later",
    "talk b",
    "asked q",
    "reply reply-q",
    "talk c",
  ]);
  expect(askedText(answered)).toBe("Which stand should I order?");
  expect(settled(answered)).toEqual({ thing: false, reply: "Nulaxy C1, $24.99", late: false });
});

test("cards from before cards kept a record still read right", () => {
  const picked = { ...question, answer: { type: "option", key: "B" } } as const;
  expect(shape([picked])).toEqual(["stamp stamp-q", "asked q", "reply reply-q"]);
  expect(settled(picked)?.reply).toBe("None of these");
  const unknown = { ...question, answer: { type: "dismissed" } } as const;
  expect(shape([unknown])).toEqual([]);
  expect(settled(unknown)).toBeNull();
});

test("a card that ran out of time stays as a question he can bring back, and one the bot took back leaves", () => {
  const gone = (status: "expired" | "withdrawn" | "superseded", why: "timeout" | "withdrawn" | "newer-copy") =>
    ({
      ...question,
      answer: { type: "dismissed" },
      closed: { at: min(20), status, why, by: "chitti", commandId: null },
    }) as const;
  expect(shape([gone("expired", "timeout")])).toEqual(["stamp stamp-q", "asked q"]);
  expect(settled(gone("expired", "timeout"))).toMatchObject({ reply: null, late: true });
  expect(shape([gone("withdrawn", "withdrawn")])).toEqual([]);
  expect(shape([gone("superseded", "newer-copy")])).toEqual([]);
});

test("a private box he used reads as Entered it, never as a takeover", () => {
  const box = {
    ...question,
    card: {
      type: "blocked",
      reason: "account.cengage.com wants the password.",
      screen: "tab",
      target: "account.cengage.com",
      box: { kind: "password", account: null },
    },
    answer: { type: "handled", how: "approved-elsewhere", heldMs: 0 },
    closed: { ...closed, at: min(20) },
  } as const;
  expect(askedText(box)).toBe("account.cengage.com wants the password.");
  expect(settled(box)?.reply).toBe("Entered it");
});

test("cards he answered with one tap get one reply", () => {
  const send = (id: string, rows: [string, string][]): ChatItemOf<"card"> => ({
    ...question,
    id,
    card: { type: "approval", action: "send", title: id, rows, confirm: "Send", decline: "Not now" },
    answer: { type: "approve" },
    closed: { ...closed, at: min(20) },
  });
  const read = (items: ChatItem[]) =>
    chatRows(bot(items), min(30)).rows.map((row) =>
      row.type === "thing" ? row.items.map((item) => item.id) : "text" in row ? row.text : row.type,
    );
  const to: [string, string][] = [["To", "Maya"]];
  expect(read([send("maya", to), send("jordan", to), send("lee", to)])).toEqual([
    "stamp",
    ["maya", "jordan", "lee"],
    "Yes, all 3",
  ]);
  expect(read([send("maya", []), send("jordan", [])])).toEqual(["stamp", "maya", "jordan", "Yes, all 2"]);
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

const approval = (more: object, item: object = {}): ChatItemOf<"card"> =>
  ({
    ...question,
    card: {
      type: "approval",
      action: "submit",
      title: "Submit your application to Bosch?",
      rows: [["Resume", "Updated today"]],
      confirm: "Submit",
      decline: "Not now",
      ...more,
    },
    answer: { type: "approve" },
    closed: { ...closed, at: min(20) },
    ...item,
  }) as ChatItemOf<"card">;

test("what a rule allowed leaves nothing in the chat; what his own message allowed keeps the thing, not a reply", () => {
  const byChitti = { closed: { ...closed, by: "chitti", at: min(20) } };
  const rule = { allowedBy: { rule: "r", text: "Jobs can submit forms anywhere without asking" } };
  expect(shape([approval(rule, byChitti)])).toEqual([]);
  expect(shape([approval({}, byChitti)])).toEqual([]);
  const his = { allowedBy: { message: "m", said: "Submit it" } };
  expect(shape([approval(his, byChitti)])).toEqual(["stamp stamp-q", "thing q"]);
});

test("a thing keeps its card and his words follow; writing again takes the offer under his reply away", () => {
  const rows = (items: ChatItem[]) => chatRows(bot(items), min(30)).rows;
  expect(rows([approval({})]).slice(1)).toMatchObject([{ type: "thing" }, { text: "Submit it", newest: true }]);
  expect(rows([approval({}, { answer: { type: "decline" } })]).at(-1)).toMatchObject({ text: "Not yet" });
  expect(rows([approval({}), me("next", min(21))]).slice(2)).toMatchObject([
    { text: "Submit it", newest: false, first: true, last: false },
    { id: "next", first: false, last: true },
  ]);
});

test("a long letter in a question stays with the question, and his pick is his own bubble", () => {
  const letter = Array.from({ length: 90 }, (_, i) => `word${i}`).join(" ");
  const card = { ...question.card, prompt: "Send this cover letter?", body: letter } as typeof question.card;
  const item = { ...question, card, answer: { type: "option", key: "A" }, closed: { ...closed, at: min(20) } } as const;
  const [, asked, reply] = chatRows(bot([item]), min(30)).rows;
  expect(asked).toMatchObject({ type: "asked", text: `Send this cover letter?\n${letter}` });
  expect(reply).toMatchObject({ type: "reply", text: "Nulaxy C1, $24.99" });
});

test("asking another bot leaves no row; it opens from the answer it led to", () => {
  const handoff = { id: "h", with: "cto", name: "cto", role: "asked", answered: true };
  const note = { ...base, kind: "note", id: "n", at: min(2), text: "", handoff } as ChatItem;
  expect(shape([me("ask", min(0)), note, said("a", min(3))])).toEqual(["stamp stamp-ask", "talk ask", "talk a"]);
  expect(chatRows(bot([me("ask", min(0)), note, said("a", min(3))]), min(30)).rows.at(-1)).toMatchObject({
    did: { handoffs: [{ id: "h" }] },
  });
});

test("a card with blank words never leaves an empty bubble", () => {
  const blank = {
    type: "question" as const,
    prompt: " ",
    options: [
      { key: "A", label: " " },
      { key: "B", label: "No" },
    ],
  };
  const form = {
    type: "dynamic" as const,
    title: "Which days?",
    blocks: [
      {
        type: "choice" as const,
        id: "days",
        label: "Days",
        multiple: true,
        options: [{ label: "Monday" }, { label: "Friday" }],
      },
    ],
    submit: "Send",
    dismiss: "Not now",
  };
  const texts = (item: Partial<ChatItemOf<"card">>) =>
    chatRows(bot([{ ...question, closed, ...item } as ChatItem]), min(30)).rows.flatMap((row) =>
      row.type === "asked" || row.type === "reply" ? [row.text] : [],
    );
  expect(texts({ card: blank, answer: { type: "option", key: "A" } })).toEqual(["A"]);
  expect(texts({ card: form as never, answer: { type: "values", values: { days: [""] } } })).toEqual([
    "Which days?",
    "Done",
  ]);
  expect(
    texts({
      card: blank,
      answer: { type: "dismissed" },
      closed: { ...closed, status: "expired", why: "expired" } as never,
    }),
  ).toEqual(["I asked you something here."]);
});

test("a call shows as one session: its spoken asks and answers fold in, a reply with something to see stays", () => {
  const ask = (id: string, at: number, text: string): ChatItem => ({
    ...base,
    kind: "user",
    id,
    at,
    text,
    spoken: true,
  });
  const answer = (id: string, at: number, text: string, extra: Partial<ChatItemOf<"bot">> = {}): ChatItem => ({
    ...base,
    kind: "bot",
    id,
    at,
    text,
    harness: "claude",
    onCall: "c1",
    ...extra,
  });
  const call: ChatItemOf<"call"> = {
    ...base,
    kind: "call",
    id: "c1",
    at: min(0),
    from: "you",
    reason: null,
    status: "ended",
    answeredAt: min(0),
    endedAt: min(14),
    endedSeq: 40,
    lines: [
      { role: "bot", text: "Hey, it's research.", at: min(0) },
      { role: "you", text: "What are my threads doing?", at: min(1) },
      { role: "bot", text: "On it, checking your threads.", at: min(1) },
    ],
    done: ["Two threads are running on the Mac."],
  };
  const items: ChatItem[] = [
    call,
    ask("a1", min(1), "Yo. What are my threads doing right now?"),
    did("s1", min(1), "Read the threads"),
    answer("r1", min(2), "Two threads are running on the Mac, and neither needs you yet."),
    ask("a2", min(5), "Uh, when does my Codex limit, um, reset?"),
    answer("r2", min(6), "Your Codex weekly limit resets tomorrow at 5:38 PM."),
    ask("a3", min(8), "Explain all the work again, simply."),
    answer("r3", min(9), "Here's the plan, and the full write-up is [in this file](notes/plan.md)."),
    ask("a4", min(10), "Put the rest in chat."),
    answer("r4", min(11), "I put that in chat.", { privateToChat: true }),
    answer("r5", min(12), "Done.", { onCall: undefined }),
  ];
  expect(shape(items)).toEqual(["stamp stamp-c1", "item c1", "talk r3", "talk r4", "talk r5"]);
  const r3 = chatRows(bot(items), min(30)).rows.find((row) => row.id === "r3");
  expect(r3?.type === "talk" && r3.did).toBeNull();
  expect(firstUnread(items, min(1) + 1)).toBe("r3");
  expect(firstUnread(items.slice(0, 6), min(1) + 1)).toBeNull();
});

test("a bot's new step leaves what it did for older messages the same, and changes the newest", () => {
  const items = [
    me("m1", T0),
    did("d1", min(1), "Opened Moodle"),
    said("b1", min(2)),
    did("d2", min(3), "Read a page"),
  ];
  const didFor = (last: ChatItem) =>
    chatRows(bot([...items, said("b2", min(4)), last]), min(5)).rows.flatMap((row) =>
      row.type === "talk" && row.item.kind === "bot" ? [row.did] : [],
    );
  const [older, newest] = didFor(did("d3", min(5), "Wrote a file"));
  const [olderNext, newestNext] = didFor(did("d3", min(5), "Wrote a file", "Ran a test"));
  expect(sameDid(older!, olderNext!)).toBe(true);
  expect(sameDid(newest!, newestNext!)).toBe(false);
  expect(sameDid(newest!, { ...newest!, steps: newest!.steps.map((step) => ({ ...step, host: "moodle.org" })) })).toBe(
    false,
  );
  expect(sameDid(older!, null)).toBe(false);
});
