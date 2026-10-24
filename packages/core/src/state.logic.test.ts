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
  prefers: null,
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
