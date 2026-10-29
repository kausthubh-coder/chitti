import { expect, test } from "bun:test";
import { activity, firstUnread, quoteOf, reactionGroups, replyLabel, stepsLine } from "./chat.logic.ts";
import type { BotState, ChatItem } from "./protocol.ts";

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
  expect(activity(working([asked]), false)).toBe("thinking…");
  expect(activity(working([asked]), true)).toBe("typing…");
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
  expect(activity(working([asked, searching]), false)).toBe("searching…");
  expect(activity(working([asked, { ...searching, open: false }]), false)).toBe("thinking…");
  expect(
    activity(
      working(
        [asked, { ...searching, open: false }],
        [{ id: "w1", task: "Book it", worker: "sol", harness: "codex", startedAt: 12 }],
      ),
      false,
    ),
  ).toBe("working…");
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

test("the chat preview says browsing only while the live browser tile is still open", () => {
  const tile: ChatItem = {
    kind: "card",
    id: "w1",
    botId: "inbox",
    at: 11,
    answer: null,
    card: { type: "watch", screen: "tab", target: null, note: "Browsing in its own Chrome" },
  };
  expect(activity(working([tile]), false)).toBe("browsing…");
  expect(activity(working([{ ...tile, answer: { type: "dismissed" } }]), false)).toBe("thinking…");
});
