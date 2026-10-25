import { expect, test } from "bun:test";
import { firstUnread, quoteOf, reactionGroups, replyLabel, stepsLine } from "./chat.logic.ts";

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
