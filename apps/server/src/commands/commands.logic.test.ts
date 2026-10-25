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
        skills: [],
        createdAt: 10,
      },
    },
  ]);
  const created = first[0];
  if (created?.type !== "bot.created") throw new Error("expected bot.created");
  const state = {
    ...emptyState(),
    seq: 1,
    bots: { money: { bot: created.bot, items: [], turn: null, harness: null, sessions: {} } },
  };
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
    ...emptyState(),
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
          skills: [],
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

test("accepting a merge keeps one fact with the merged text and forgets the rest; declining changes nothing", () => {
  const fact = (id: string, text: string) => ({
    id,
    scope: "team",
    text,
    source: "learned from chats",
    at: 1,
    pinned: false,
  });
  const state = {
    ...emptyState(),
    seq: 3,
    facts: {
      f1: fact("f1", "Prefers brief answers."),
      f2: fact("f2", "Likes short replies; reads on his phone between classes."),
    },
    tidy: {
      p1: {
        id: "p1",
        kind: "merge" as const,
        factIds: ["f2", "f1"],
        text: "Likes short replies; reads on his phone between classes.",
        reason: "same idea",
        at: 2,
      },
    },
  };
  expect(decide(state, { type: "tidy.resolve", proposalId: "p1", accept: true }, 9, id)).toEqual([
    { type: "tidy.resolved", proposalId: "p1", accepted: true },
    { type: "fact.removed", factId: "f1" },
    { type: "fact.updated", factId: "f2", patch: { text: "Likes short replies; reads on his phone between classes." } },
  ]);
  expect(decide(state, { type: "tidy.resolve", proposalId: "p1", accept: false }, 9, id)).toEqual([
    { type: "tidy.resolved", proposalId: "p1", accepted: false },
  ]);
});

test("importing facts keeps their source and date, skips repeats, and refuses an unknown bot", () => {
  const school = decide(
    emptyState(),
    { type: "bot.create", id: "school", about: "", apps: [], template: "school" },
    5,
    id,
  )[0];
  if (school?.type !== "bot.created") throw new Error("expected bot.created");
  expect(school.bot.template).toBe("school");
  const state = {
    ...emptyState(),
    seq: 1,
    bots: { school: { bot: school.bot, items: [], turn: null, harness: null, sessions: {} } },
    facts: {
      old: {
        id: "old",
        scope: "school",
        text: "CSC 316 workshops are due at 11:55 PM.",
        source: "x",
        at: 1,
        pinned: false,
      },
    },
  };
  const fact = (text: string, at = Date.UTC(2026, 9, 22)) => ({
    scope: "school",
    text,
    source: "Codex school memory: workflows.md",
    at,
    pinned: false,
  });
  const events = decide(
    state,
    {
      type: "fact.import",
      facts: [
        fact("CSC 316 workshops are due at 11:55 PM"),
        fact("CSC 230 exercises are due at 11:59 PM."),
        fact("CSC 230 exercises are due at 11:59 PM."),
      ],
    },
    9,
    id,
  );
  expect(events).toEqual([
    {
      type: "fact.added",
      fact: { ...fact("CSC 230 exercises are due at 11:59 PM."), id: expect.any(String) },
    },
  ]);
  expect(() => decide(state, { type: "fact.import", facts: [{ ...fact("Anything"), scope: "study" }] }, 9, id)).toThrow(
    "There's no bot named study.",
  );
});

test("browser take-over holds just that bot's browser and leaves the desktop free", () => {
  const state = emptyState();
  const created = decide(state, { type: "bot.create", id: "school", about: "", apps: [] }, 1, id)[0];
  if (created?.type !== "bot.created") throw new Error("expected bot");
  state.bots.school = { bot: created.bot, items: [], turn: null, harness: null, sessions: {} };
  expect(decide(state, { type: "screen.take", botId: "school", itemId: null, screen: "tab" }, 2, id)).toEqual([
    { type: "lease.changed", resource: "browser:school", holder: "you", epoch: 1 },
  ]);
  state.leases["browser:school"] = { holder: "you", since: 2, epoch: 1 };
  expect(decide(state, { type: "screen.give", botId: "school", heldMs: 1000, cancel: false }, 3, id)).toEqual([
    { type: "lease.changed", resource: "browser:school", holder: null, epoch: 1 },
  ]);
  expect(() => decide(state, { type: "screen.take", botId: "school", itemId: null, screen: "tab" }, 3, id)).toThrow();
});
