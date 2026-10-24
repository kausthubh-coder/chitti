import { expect, test } from "bun:test";
import { emptyState } from "@chitti/core/state.logic";
import { decide } from "./commands.logic.ts";

let n = 0;
const id = () => `id-${++n}`;

test("new bots get the next unused color and refuse duplicate names", () => {
  const first = decide(
    emptyState(),
    { type: "bot.create", id: "money", about: "Track bills.", apps: ["gmail"] },
    10,
    id,
  );
  expect(first).toEqual([
    {
      type: "bot.created",
      bot: {
        id: "money",
        color: "blue",
        blob: 0,
        about: "Track bills.",
        task: "",
        apps: ["gmail"],
        prefers: null,
        createdAt: 10,
      },
    },
  ]);
  const created = first[0];
  if (created?.type !== "bot.created") throw new Error("expected bot.created");
  const state = { seq: 1, bots: { money: { bot: created.bot, items: [], turn: null, harness: null, sessions: {} } } };
  expect(() => decide(state, { type: "bot.create", id: "money", about: "", apps: [] }, 11, id)).toThrow(
    "There's already a bot named money.",
  );
  expect(decide(state, { type: "bot.create", id: "travel", about: "", apps: [] }, 12, id)[0]).toMatchObject({
    bot: { color: "teal", blob: 1 },
  });
});

test("answering a question echoes the choice as his message; a second answer is refused", () => {
  const card = {
    kind: "card" as const,
    id: "c1",
    botId: "inbox",
    at: 1,
    answer: null,
    card: {
      type: "question" as const,
      prompt: "Which?",
      options: [
        { key: "A", label: "Medium" },
        { key: "B", label: "LinkedIn" },
      ],
    },
  };
  const state = {
    seq: 2,
    bots: {
      inbox: {
        bot: {
          id: "inbox",
          color: "orange" as const,
          blob: 2,
          about: "",
          task: "",
          apps: [],
          prefers: null,
          createdAt: 0,
        },
        items: [card],
        turn: null,
        harness: null,
        sessions: {},
      },
    },
  };
  const events = decide(
    state,
    { type: "card.answer", botId: "inbox", itemId: "c1", answer: { type: "option", key: "B" } },
    5,
    () => "echo",
  );
  expect(events).toEqual([
    { type: "card.answered", botId: "inbox", itemId: "c1", answer: { type: "option", key: "B" } },
    { type: "item.added", item: { kind: "user", id: "echo", botId: "inbox", at: 5, text: "B. LinkedIn" } },
  ]);
  const answered = {
    ...state,
    bots: { inbox: { ...state.bots.inbox, items: [{ ...card, answer: { type: "option" as const, key: "B" } }] } },
  };
  expect(() =>
    decide(
      answered,
      { type: "card.answer", botId: "inbox", itemId: "c1", answer: { type: "option", key: "A" } },
      6,
      id,
    ),
  ).toThrow("That card was already answered.");
});
