import { expect, test } from "bun:test";
import {
  activity,
  firstUnread,
  placeItems,
  quoteOf,
  quoteSelection,
  reactionGroups,
  receipt,
  replyLabel,
  stampLabel,
  stepsLine,
  watchTileShows,
} from "./chat.logic.ts";
import type { BotState, ChatItem, ChatItemOf } from "./protocol.ts";

test("one or two steps read as one sentence; more are counted", () => {
  expect(
    stepsLine([
      { kind: "search", title: "Searched Drive" },
      { kind: "tool", title: "Read PS4_final.pdf" },
    ]),
  ).toBe("Searched Drive, read PS4_final.pdf");
  expect(
    stepsLine([
      { kind: "browse", title: "Opened Moodle" },
      { kind: "command", title: "Ran a script" },
      { kind: "tool", title: "Filled your school login" },
    ]),
  ).toBe("Opened Moodle, filled your school login and 1 more");
  expect(stepsLine([])).toBe("Working");
});

test("a quote is the message's first plain line, clipped, from whoever said it", () => {
  expect(
    quoteOf({
      kind: "bot",
      id: "m1",
      botId: "inbox",
      at: 1,
      text: "**Booked** the 9:40 train.\n\nSeat 12A.",
      harness: null,
    }),
  ).toEqual({
    id: "m1",
    from: "inbox",
    text: "Booked the 9:40 train. …",
  });
  const long = "a".repeat(200);
  expect(quoteOf({ kind: "user", id: "u1", botId: "inbox", at: 1, text: long }).text).toBe(`${"a".repeat(159)}…`);
  expect(quoteOf({ kind: "user", id: "u1", botId: "inbox", at: 1, text: "ok" }).from).toBe("you");
});

test("reactions group by emoji in the order they came, marking his own", () => {
  expect(
    reactionGroups([
      { by: "inbox", emoji: "👍", at: 3 },
      { by: "you", emoji: "❤️", at: 1 },
      { by: "school", emoji: "👍", at: 5 },
    ]),
  ).toEqual([
    { emoji: "❤️", count: 1, mine: true },
    { emoji: "👍", count: 2, mine: false },
  ]);
  expect(reactionGroups(undefined)).toEqual([]);
});

test("the New divider goes before the first thing he hasn't read that he didn't write", () => {
  const items = [
    { kind: "bot" as const, id: "a", botId: "x", at: 10, text: "old", harness: null },
    { kind: "user" as const, id: "b", botId: "x", at: 20, text: "from my phone" },
    { kind: "bot" as const, id: "c", botId: "x", at: 30, text: "new", harness: null },
  ];
  expect(firstUnread(items, 15)).toBe("c");
  expect(firstUnread(items, 30)).toBeNull();
  expect(firstUnread(items, 0)).toBeNull();
});

test("New never sits above something the chat doesn't show, like a stopped turn's hidden steps", () => {
  const items: ChatItem[] = [
    { kind: "user", id: "a", botId: "x", at: 20, text: "from my phone" },
    { kind: "steps", id: "b", botId: "x", at: 21, steps: [{ kind: "think", title: "thinking" }], open: false },
  ];
  expect(firstUnread(items, 15)).toBeNull();
  const reply = { kind: "bot" as const, id: "c", botId: "x", at: 30, text: "done", harness: null };
  expect(firstUnread([...items, reply], 15)).toBe("c");
});

test("New skips a card he already answered on another device, but not a filled-in form that stays in the chat", () => {
  const answered: ChatItem = {
    kind: "card",
    id: "q",
    botId: "x",
    at: 20,
    answer: { type: "option", key: "A" },
    card: { type: "question", prompt: "Window or aisle?", options: [{ key: "A", label: "Window" }] },
  };
  expect(firstUnread([answered], 15)).toBeNull();
  const form: ChatItemOf<"card"> = {
    kind: "card",
    id: "f",
    botId: "x",
    at: 21,
    answer: { type: "values", values: { seat: "aisle" } },
    card: {
      type: "dynamic",
      title: "Seat",
      blocks: [{ type: "text", text: "Which seat?" }],
      submit: "Send",
      dismiss: "Not now",
    },
  };
  expect(firstUnread([answered, form], 15)).toBe("f");
  expect(firstUnread([answered, { ...form, answer: { type: "decline" } }], 15)).toBeNull();
});

test("the line above a reply says who answered whom", () => {
  expect(replyLabel("you", "inbox")).toBe("You replied to inbox");
  expect(replyLabel("you", "you")).toBe("You replied to yourself");
  expect(replyLabel("inbox", "you")).toBe("inbox replied to you");
  expect(replyLabel("inbox", "inbox")).toBe("inbox replied to itself");
});

const working = (items: ChatItem[], works: BotState["works"] = []): BotState => ({
  bot: { id: "inbox", color: "teal", blob: 0, about: "", task: "", apps: [], skills: [], createdAt: 0 },
  items,
  turn: { id: "t1", harness: "claude", startedAt: 10 },
  harness: "claude",
  sessions: {},
  works,
});

test("the status says what the bot is doing right now, in words, until the turn ends or it asks him", () => {
  const asked: ChatItem = { kind: "user", id: "u1", botId: "inbox", at: 9, text: "Find my train" };
  expect(activity(working([asked]), false)).toBe("Thinking it over…");
  expect(activity(working([asked]), true)).toBe("Typing…");
  const searching: ChatItem = {
    kind: "steps",
    id: "s1",
    botId: "inbox",
    at: 11,
    open: true,
    by: "worker",
    steps: [
      { kind: "browse", title: "Opened trainline.com" },
      { kind: "search", title: "Searched the web for “9:40 to Oxford”" },
    ],
  };
  expect(activity(working([asked, searching]), false)).toBe("Looking things up…");
  expect(activity(working([asked, { ...searching, open: false }]), false)).toBe("Working it out…");
  expect(
    activity(
      working(
        [asked, { ...searching, open: false }],
        [{ id: "w1", task: "Book it", worker: "sol", harness: "codex", startedAt: 12 }],
      ),
      false,
    ),
  ).toBe("Working with a helper…");
  const question: ChatItem = {
    kind: "card",
    id: "c1",
    botId: "inbox",
    at: 13,
    answer: null,
    card: {
      type: "question",
      prompt: "Window or aisle?",
      options: [
        { key: "A", label: "Window" },
        { key: "B", label: "Aisle" },
      ],
    },
  };
  expect(activity(working([asked, question]), false)).toBeNull();
  expect(activity({ ...working([asked]), turn: null }, false)).toBeNull();
});

test("the status says it is on a page only while the live browser tile is still open", () => {
  const tile: ChatItem = {
    kind: "card",
    id: "w1",
    botId: "inbox",
    at: 11,
    answer: null,
    card: { type: "watch", screen: "tab", target: null, note: "Browsing in its own Chrome" },
  };
  expect(activity(working([tile]), false)).toBe("Looking through a page…");
  expect(activity(working([{ ...tile, answer: { type: "dismissed" } }]), false)).toBe("Thinking it over…");
});

test("the live browser tile hides while a blocked card shows the same screen", () => {
  const tile: ChatItem = {
    kind: "card",
    id: "w1",
    botId: "school",
    at: 11,
    answer: null,
    card: { type: "watch", screen: "tab", target: null, note: "Browsing in its own Chrome" },
  };
  const stuck = { type: "blocked", reason: "Chrome stopped responding.", screen: "tab", target: null } as const;
  const blocked: ChatItem = { kind: "card", id: "b1", botId: "school", at: 12, answer: null, card: stuck };
  const desktop: ChatItem = { ...blocked, id: "b2", card: { ...stuck, screen: "desktop" } };
  expect(watchTileShows(working([tile]), tile)).toBe(true);
  expect(watchTileShows(working([tile, blocked]), tile)).toBe(false);
  expect(
    watchTileShows(working([tile, { ...blocked, answer: { type: "handled", how: "took-over", heldMs: 5 } }]), tile),
  ).toBe(true);
  expect(watchTileShows(working([tile, desktop]), tile)).toBe(true);
  expect(watchTileShows(working([{ ...blocked, at: 5 }, tile]), tile)).toBe(true);
  expect(watchTileShows({ ...working([tile]), turn: null }, tile)).toBe(false);
  expect(watchTileShows(working([{ ...tile, at: 9 }]), { ...tile, at: 9 })).toBe(false);
});

const at = (text: string) => new Date(text).getTime();

test("a time header reads like Messages: today, yesterday, this week by name, then the date", () => {
  const now = at("2026-10-29T15:00:00");
  expect(stampLabel(at("2026-10-29T09:22:00"), now)).toEqual({ day: "Today", time: "9:22 AM" });
  expect(stampLabel(at("2026-10-28T14:14:00"), now)).toEqual({ day: "Yesterday", time: "2:14 PM" });
  expect(stampLabel(at("2026-10-26T08:05:00"), now)).toEqual({ day: "Monday", time: "8:05 AM" });
  expect(stampLabel(at("2026-10-20T16:30:00"), now)).toEqual({ day: "Tue, Oct 20", time: "at 4:30 PM" });
});

test("bubbles group into runs by sender; a time header goes on each new day and after an hour's quiet", () => {
  const now = at("2026-10-29T15:00:00");
  const user = (id: string, time: string): ChatItem => ({ kind: "user", id, botId: "x", at: at(time), text: id });
  const bot = (id: string, time: string): ChatItem => ({
    kind: "bot",
    id,
    botId: "x",
    at: at(time),
    text: id,
    harness: null,
  });
  const hiddenSteps: ChatItem = {
    kind: "steps",
    id: "s",
    botId: "x",
    at: at("2026-10-29T09:02:30"),
    open: false,
    by: "worker",
    steps: [{ kind: "browse", title: "Opened a page" }],
  };
  const note: ChatItem = { kind: "note", id: "n", botId: "x", at: at("2026-10-29T09:04:00"), text: "New routine" };
  const items = [
    user("u1", "2026-10-28T20:00:00"),
    user("u2", "2026-10-29T09:00:00"),
    bot("b1", "2026-10-29T09:02:00"),
    hiddenSteps,
    bot("b2", "2026-10-29T09:03:00"),
    note,
    bot("b3", "2026-10-29T09:05:00"),
    bot("b4", "2026-10-29T10:30:00"),
  ];
  expect(placeItems(items, now)).toEqual([
    { stamp: { day: "Yesterday", time: "8:00 PM" }, first: true, last: true },
    { stamp: { day: "Today", time: "9:00 AM" }, first: true, last: true },
    { stamp: null, first: true, last: false },
    { stamp: null, first: false, last: false },
    { stamp: null, first: false, last: true },
    { stamp: null, first: false, last: false },
    { stamp: null, first: true, last: true },
    { stamp: { day: "Today", time: "10:30 AM" }, first: true, last: true },
  ]);
});

test("his last message says Delivered until the bot starts on it or answers, then Read", () => {
  const sent: ChatItem = { kind: "user", id: "u1", botId: "inbox", at: 20, text: "And the return?" };
  expect(receipt({ ...working([sent]), turn: { id: "t1", harness: "claude", startedAt: 10 } })).toEqual({
    id: "u1",
    label: "Delivered",
  });
  expect(receipt({ ...working([sent]), turn: { id: "t2", harness: "claude", startedAt: 21 } })).toEqual({
    id: "u1",
    label: "Read",
  });
  const answer: ChatItem = { kind: "bot", id: "b1", botId: "inbox", at: 30, text: "6:10 back", harness: null };
  expect(receipt({ ...working([sent, answer]), turn: null })).toEqual({ id: "u1", label: "Read" });
  expect(receipt({ ...working([answer]), turn: null })).toBeNull();
});

test("his message stays Read after he stops the bot before it says anything", () => {
  const sent: ChatItem = { kind: "user", id: "u1", botId: "inbox", at: 20, text: "And the return?" };
  expect(receipt({ ...working([sent]), turn: null, heardAt: 21 })).toEqual({ id: "u1", label: "Read" });
  expect(receipt({ ...working([sent]), turn: null, heardAt: 10 })).toEqual({ id: "u1", label: "Delivered" });
});

test("an excerpt keeps the author's words, including code, punctuation and table cells", () => {
  const user = { kind: "user" as const, id: "msg", botId: "school", at: 1, text: "Try **not** to drop 𐐀\nTomorrow" };
  expect(quoteSelection(user, "**not** to drop 𐐀\nTomorrow")).toEqual({
    id: "msg",
    from: "you",
    text: "**not** to drop 𐐀 Tomorrow",
    excerpt: true,
  });
  expect(quoteSelection(user, "not to drop")).toBeNull();
  const bot = {
    kind: "bot" as const,
    id: "b",
    botId: "school",
    at: 2,
    harness: null,
    text: "| Class | Time |\n| --- | --- |\n| Maths | 4 pm |\n\n\u0060\u0060\u0060\nhello\n\u0060\u0060\u0060",
  };
  expect(quoteSelection(bot, "Maths\t4 pm\nhello")).toEqual({
    id: "b",
    from: "school",
    text: "Maths 4 pm hello",
    excerpt: true,
  });
  expect(quoteSelection({ ...user, text: "a".repeat(2001) }, "a".repeat(2001))).toBeNull();
});
