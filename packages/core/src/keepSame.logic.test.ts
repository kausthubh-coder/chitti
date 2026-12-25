import { expect, test } from "bun:test";
import { nameOf } from "./bots.logic.ts";
import { chatRows, openAsks } from "./chatRows.logic.ts";
import { keepSame } from "./keepSame.logic.ts";
import type { AppState, Bot, Card, ChatItem, ChatItemOf, ChittiEvent, EventBody } from "./protocol.ts";
import { canUndo } from "./rules.logic.ts";
import { applyEvent, emptyState } from "./state.logic.ts";
import { siteRule } from "./testRules.ts";

const bot = (id: string): Bot => ({
  id,
  color: "orange",
  blob: 2,
  job: "",
  task: "",
  apps: [],
  skills: [],
  createdAt: 1,
});
const said = (botId: string, id: string, text = id): EventBody => ({
  type: "item.added",
  item: { kind: "bot", id, botId, at: 1000, text, harness: null },
});
const working = (botId: string, ...titles: string[]): EventBody => {
  const item: ChatItem = {
    kind: "steps",
    id: `${botId}-steps`,
    botId,
    at: 2000,
    steps: titles.map((title) => ({ kind: "browse", title })),
    open: true,
  };
  return { type: "item.added", item };
};
const card: Card = {
  type: "question",
  prompt: "Which one?",
  options: [
    { key: "A", label: "Red" },
    { key: "B", label: "Blue" },
  ],
};

function after(state: AppState, ...bodies: EventBody[]) {
  return bodies.reduce((s, body) => applyEvent(s, { ...body, seq: s.seq + 1, at: 3000 + s.seq } as ChittiEvent), state);
}

const start = after(
  emptyState(),
  { type: "bot.created", bot: bot("inbox") },
  { type: "bot.created", bot: bot("school") },
  said("inbox", "hello"),
  said("inbox", "done"),
  { type: "item.added", item: { kind: "card", id: "ask", botId: "inbox", at: 2000, card, answer: null } },
);
const openChat = (state: AppState) => ({
  rows: chatRows(state.bots.inbox!, 5000).rows,
  asks: openAsks(state, "inbox"),
  name: nameOf(state, "inbox"),
});

test("work by another bot leaves everything the open chat shows untouched", () => {
  const shown = openChat(start);
  const next = after(
    start,
    working("school", "Reading a page"),
    { type: "lease.changed", resource: "browser:school", holder: "school", epoch: 1 },
    said("school", "found it"),
  );
  expect(keepSame(shown, openChat(next))).toBe(shown);
});

test("a new message in the open chat replaces only the rows it changed", () => {
  const shown = openChat(start);
  const next = openChat(after(start, said("inbox", "more")));
  const kept = keepSame(shown, next);
  expect(kept).toEqual(next);
  const changed = kept.rows.filter((row) => !shown.rows.includes(row)).map(({ id }) => id);
  expect(changed).toEqual(["done", "more"]);
  expect(kept.asks).toBe(shown.asks);
});

test("a card answered on another device, a rename and an undone rule all show", () => {
  const shown = openChat(start);
  const answered = after(start, {
    type: "card.answered",
    botId: "inbox",
    itemId: "ask",
    answer: { type: "option", key: "B" },
  });
  const kept = keepSame(shown, openChat(answered));
  expect(kept.asks).toEqual([]);
  expect(kept.rows.at(-1)).toMatchObject({ type: "reply", text: "Blue" });

  const renamed = after(answered, { type: "bot.updated", botId: "inbox", patch: { name: "Mail" } });
  expect(keepSame(kept, openChat(renamed)).name).toBe("Mail");

  const rule = siteRule("own", "inbox", "https://example.com", "submit");
  const line: ChatItemOf<"note"> = {
    kind: "note",
    id: "n",
    botId: "inbox",
    at: rule.savedAt,
    text: "Saved.",
    rule: { id: rule.id, undo: [] },
  };
  const undo = (state: AppState) => ({ rule: state.rules[rule.id], undo: canUndo(state, line) });
  const withRule = after(renamed, { type: "rule.saved", rule });
  const offered = keepSame(undo(renamed), undo(withRule));
  expect(offered.undo).toBe(true);
  expect(keepSame(offered, undo(after(withRule, { type: "rule.removed", ruleId: rule.id })))).toEqual({
    rule: undefined,
    undo: false,
  });
});

test("the same chat sent again after a dropped connection counts as unchanged", () => {
  const shown = openChat(start);
  expect(keepSame(shown, openChat(structuredClone(start)))).toBe(shown);
});

test("a field that goes missing or turns undefined is a change", () => {
  const before: { a: number; b?: number } = { a: 1, b: 2 };
  expect(keepSame(before, { a: 1 })).toEqual({ a: 1 });
  expect(Object.keys(keepSame<{ a: number; b?: number }>({ a: 1 }, { a: 1, b: undefined }))).toEqual(["a", "b"]);
  expect(keepSame([1, 2, 3], [1, 2])).toEqual([1, 2]);
  expect(keepSame<object | undefined>(undefined, { a: 1 })).toEqual({ a: 1 });
});
