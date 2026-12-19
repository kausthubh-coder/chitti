import { expect, test } from "bun:test";
import type { EventBody } from "@chitti/core/protocol";
import { historyEntries, historyPage } from "./history.logic.ts";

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

test("history lists this chat's messages with their ids, newest last, without step lines", () => {
  expect(historyPage(historyEntries(events, "infra"), {})).toBe(
    [
      "[u1] 2026-10-20 09:00 Kausthubh: Renew kausthubh.dev before it expires",
      "[c1] 2026-10-20 09:02 Card: Pay $12.20 to Cloudflare? (answered: approve)",
      "[b1] 2026-10-20 09:03 You: Renewed for a year, $12.20.",
      "[u2] 2026-10-20 09:05 Kausthubh: What's due this week?",
    ].join("\n"),
  );
});

test("history searches by words and pages back from an id or a date", () => {
  const entries = historyEntries(events, "infra");
  expect(historyPage(entries, { query: "pay CLOUDFLARE" })).toBe(
    "[c1] 2026-10-20 09:02 Card: Pay $12.20 to Cloudflare? (answered: approve)",
  );
  expect(historyPage(entries, { before: "u2", limit: 1 })).toBe(
    '[b1] 2026-10-20 09:03 You: Renewed for a year, $12.20.\n(2 more before this; pass before="b1")',
  );
  expect(historyPage(entries, { before: "2026-10-20T09:01:00Z" })).toBe(
    "[u1] 2026-10-20 09:00 Kausthubh: Renew kausthubh.dev before it expires",
  );
  expect(historyPage(entries, { before: "u1" })).toBe("Nothing older in this chat.");
  expect(historyPage(entries, { query: "passport" })).toBe("Nothing in this chat matches that.");
  expect(historyPage(entries, { before: "nope" })).toBe("No message with id nope, and it isn't a date.");
});

test("an assistant session reads back as his and the bot's spoken lines, not a call", () => {
  const entries = historyEntries(
    [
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
    ],
    "infra",
  );
  expect(historyPage(entries, {})).toBe(
    "[0-v1] 2026-10-20 09:11 Kausthubh: Is the domain renewed?\n[2-v1] 2026-10-20 09:11 You: Yes, for a year.",
  );
});

test("a search shows the requested detail even at the end of a pasted job description", () => {
  const message = `${"Responsibilities and qualifications. ".repeat(80)}Use my systems resume for Redwood.`;
  const match = historyPage(historyEntries([user("job", 0, message)], "infra"), { query: "Redwood resume" });
  expect(match).toContain("Use my systems resume for Redwood.");
  expect(match.length).toBeLessThan(650);
});
