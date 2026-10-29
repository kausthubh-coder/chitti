import { expect, test } from "bun:test";
import type { Bot, Card, ChittiEvent, EventBody } from "./protocol.ts";
import { applyEvent, emptyState, summarize } from "./state.logic.ts";

const bot: Bot = {
  id: "inbox",
  color: "orange",
  blob: 2,
  about: "Keeps Gmail tidy.",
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

test("adding, running and removing a routine shows as quiet notes in the bot's chat", () => {
  const routine = {
    id: "r1",
    botId: "inbox",
    title: "Weekly sweep",
    prompt: "Archive promos.",
    schedule: { kind: "weekly" as const, time: "09:00", days: [1] },
    enabled: true,
    createdAt: 1,
    lastRunAt: null,
  };
  const s = replay([
    { type: "bot.created", bot },
    { type: "routine.added", routine },
    { type: "routine.ran", routineId: "r1" },
    { type: "routine.removed", routineId: "r1" },
  ]);
  expect(s.bots.inbox!.items).toEqual([
    { kind: "note", id: "note-2", botId: "inbox", at: 2000, text: 'New routine "Weekly sweep"' },
    { kind: "note", id: "note-3", botId: "inbox", at: 3000, text: 'Ran routine "Weekly sweep"' },
    { kind: "note", id: "note-4", botId: "inbox", at: 4000, text: 'Removed routine "Weekly sweep"' },
  ]);
  expect(summarize(s.bots.inbox!).line).toBe("Keeps Gmail tidy.");
});
