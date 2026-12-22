import { expect, test } from "bun:test";
import type { EventBody } from "@chitti/core/protocol";
import { historyEntries } from "../bots/history.logic.ts";
import { age, chatPassage, factPassages, opened, type Passage, rank, results } from "./search.logic.ts";

const at = (minute: number) => Date.UTC(2026, 9, 20, 9, minute);
const user = (id: string, minute: number, text: string): EventBody => ({
  type: "item.added",
  item: { kind: "user", id, botId: "infra", at: at(minute), text },
});
const bot = (id: string, minute: number, text: string): EventBody => ({
  type: "item.added",
  item: { kind: "bot", id, botId: "infra", at: at(minute), text, harness: "claude" },
});

const events: EventBody[] = [
  user("u1", 0, "Renew kausthubh.dev before it expires"),
  { type: "item.added", item: { kind: "steps", id: "s1", botId: "infra", at: at(1), steps: [], open: false } },
  {
    type: "item.added",
    item: {
      kind: "card",
      id: "c1",
      botId: "infra",
      at: at(2),
      answer: null,
      card: {
        type: "approval",
        action: "pay",
        title: "Pay $12.20 to Cloudflare?",
        rows: [],
        confirm: "Pay",
        decline: "No",
      },
    },
  },
  { type: "card.answered", botId: "infra", itemId: "c1", answer: { type: "approve" } },
  bot("b1", 3, "Renewed for a year, $12.20."),
  { type: "item.added", item: { kind: "user", id: "x1", botId: "school", at: at(4), text: "Not this chat" } },
  user("u2", 5, "What's due this week?"),
];

const now = at(0) + 8 * 86_400_000;
const chatOf = (from: readonly (EventBody & { at?: number })[]) =>
  historyEntries(from, "infra")
    .map(chatPassage)
    .filter((passage) => passage !== null);
const lines = (found: readonly Passage[], query = "") => results(found, query, now).split("\n").slice(1);

test("search reads this chat's messages and card answers with their day and age, without step lines", () => {
  expect(lines(chatOf(events))).toEqual([
    "- Oct 20 at 9:00 AM (1 week ago, may be out of date) he wrote [u1]: Renew kausthubh.dev before it expires",
    "- Oct 20 at 9:02 AM (1 week ago, may be out of date) your card [c1]: Pay $12.20 to Cloudflare? (answered: approve)",
    "- Oct 20 at 9:03 AM (1 week ago, may be out of date) you wrote [b1]: Renewed for a year, $12.20.",
    "- Oct 20 at 9:05 AM (1 week ago, may be out of date) he wrote [u2]: What's due this week?",
  ]);
});

test("search ranks the message that shares the rarest words and finds other forms of a word", () => {
  const chat = chatOf([
    ...events,
    user("u3", 6, "We decided on the blue logo for the poster"),
    user("u4", 7, "Make the poster bigger"),
  ]);
  expect(rank(chat, "pay CLOUDFLARE").map((p) => p.id)).toEqual(["c1"]);
  expect(rank(chat, "what did we decide about the poster logo last week").map((p) => p.id)).toEqual(["u3", "u4"]);
  expect(rank(chat, "renewal of the passport")).toEqual([]);
  expect(results([], "passport", now)).toBe("Nothing found. Try other words, or a date range without a query.");
});

test("opening a result shows it in full between its neighbours", () => {
  const long = `${"Responsibilities. ".repeat(80)}Use my systems resume for Redwood.`;
  const chat = chatOf([...events, user("job-12345", 6, long)]);
  expect(opened(chat, "job-", now).split("\n").slice(1)).toEqual([
    "- Oct 20 at 9:03 AM (1 week ago, may be out of date) you wrote [b1]: Renewed for a year, $12.20.",
    "- Oct 20 at 9:05 AM (1 week ago, may be out of date) he wrote [u2]: What's due this week?",
    `- Oct 20 at 9:06 AM (1 week ago, may be out of date) he wrote [job-12345]: ${long}`,
  ]);
  expect(opened(chat, "nope", now)).toBe("No message with that id in this chat.");
});

test("an assistant session reads back as his and the bot's spoken lines, not a call", () => {
  const chat = chatOf([
    { type: "call.started", botId: "infra", callId: "v1", from: "you", reason: null, assistant: true, at: at(10) },
    { type: "call.answered", botId: "infra", callId: "v1", at: at(10) },
    { type: "call.said", botId: "infra", callId: "v1", role: "you", text: "Is the domain renewed?", at: at(11) },
    {
      type: "call.said",
      botId: "infra",
      callId: "v1",
      role: "you",
      text: "(typed) and DNS?",
      typed: true,
      at: at(11),
    },
    { type: "call.said", botId: "infra", callId: "v1", role: "bot", text: "Yes, for a year.", at: at(11) },
    { type: "call.ended", botId: "infra", callId: "v1", status: "ended", at: at(12) },
  ]);
  expect(chat.map(({ from, text }) => [from, text])).toEqual([
    ["he wrote", "Is the domain renewed?"],
    ["you wrote", "Yes, for a year."],
  ]);
});

test("a search shows the requested detail even at the end of a pasted job description", () => {
  const message = `${"Responsibilities and qualifications. ".repeat(80)}Use my systems resume for Redwood.`;
  const [match] = lines(rank(chatOf([user("job", 0, message)]), "Redwood resume"), "Redwood resume");
  expect(match).toContain("Use my systems resume for Redwood.");
  expect(match!.length).toBeLessThan(550);
});

test("a replaced fact says so, a forgotten one is gone, and another bot's stays out", () => {
  const entry = (id: string, text: string) => ({ id, text, at: at(0), source: "he said" as const });
  const learned = (scope: string, id: string, text: string, replaces?: string[]) => ({
    type: "memory.learned" as const,
    scope,
    entry: entry(id, text),
    ...(replaces ? { replaces } : {}),
    at: at(10),
  });
  const facts = factPassages(
    [
      learned("infra", "a1", "The domain renews in March"),
      learned("infra", "a2", "The domain renews in October", ["a1"]),
      learned("infra", "a3", "He likes short names"),
      { type: "memory.dropped", scope: "infra", ids: ["a3"], why: "forgotten", at: at(11) },
      learned("school", "a4", "His adviser is Dr. Rao"),
      learned("team", "a5", "School mail goes to kt@school.example"),
    ],
    "infra",
  );
  expect(lines(facts)).toEqual([
    '- Oct 20 at 9:00 AM (1 week ago, may be out of date, replaced on Oct 20, 2026 by "The domain renews in October") your memory (he said): The domain renews in March',
    "- Oct 20 at 9:00 AM (1 week ago, may be out of date) your memory (he said) [a2]: The domain renews in October",
    "- Oct 20 at 9:00 AM (1 week ago, may be out of date) your memory (he said) [a5]: School mail goes to kt@school.example",
  ]);
});

test("age counts whole units", () => {
  const day = 86_400_000;
  expect([0, 60_000, 7_200_000, day, 8 * day, 65 * day, 800 * day].map((past) => age(now - past, now))).toEqual([
    "just now",
    "1 minute ago",
    "2 hours ago",
    "1 day ago",
    "1 week ago",
    "2 months ago",
    "2 years ago",
  ]);
});
