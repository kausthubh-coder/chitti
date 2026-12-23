import { expect, test } from "bun:test";
import { openAsks } from "./chatRows.logic.ts";
import { noticesOf } from "./notices.logic.ts";
import type { AppState, Asker, Card, CardWaiter, ChittiEvent, EventBody } from "./protocol.ts";
import {
  askersOf,
  openQuestions,
  questionLine,
  questionOf,
  typedQuestion,
  waitingLine,
  waitingOn,
} from "./questions.logic.ts";
import { applyEvent, emptyState } from "./state.logic.ts";

const botId = "applier";
const at = 1000;
const replay = (...bodies: EventBody[]): AppState =>
  bodies.reduce(
    (state, body, i) => applyEvent(state, { ...body, seq: i + 2, at: at + i } as ChittiEvent),
    applyEvent(emptyState(), {
      type: "bot.created",
      bot: { id: botId, color: "blue", blob: 0, job: "", task: "", apps: [], skills: [], createdAt: 0 },
      seq: 1,
      at: 0,
    } as ChittiEvent),
  );
const asks = (id: string, card: Card, waiting: string[], more: Partial<CardWaiter> = {}): EventBody => ({
  type: "item.added",
  item: {
    kind: "card",
    id,
    botId,
    at,
    answer: null,
    card,
    waiter: { kind: "message", waiting, ...more } as CardWaiter,
  },
});
const compete: Card = {
  type: "question",
  prompt: "Have you signed a non-compete?",
  options: [
    { key: "A", label: "No, never" },
    { key: "B", label: "Yes" },
  ],
};
const reference = typedQuestion("Who can be your reference?", { hint: "Name and how they know you" });
const joined = (waiting: string[], asker?: Asker): EventBody => ({
  type: "card.joined",
  botId,
  itemId: "reference",
  waiting,
  ...(asker ? { asker } : {}),
});

test("questions of one bot are one ask, with the one that holds up most first", () => {
  const state = replay(asks("compete", compete, ["Halden"]), asks("reference", reference, ["Quill", "Ostra"]));
  expect(openAsks(state, botId).map(({ id, cards }) => [id, cards.map((card) => card.id)])).toEqual([
    ["questions", ["reference", "compete"]],
  ]);
  const open = openQuestions(state, botId);
  expect(open.map((card) => questionLine(card, open))).toEqual(["1 of 2 · for Quill and Ostra", "2 of 2 · for Halden"]);
});

test("a question that a tool waits on is on the same card", () => {
  const state = replay(
    asks("compete", compete, ["Halden"]),
    asks("reference", reference, [], { kind: "tool", turnId: null, tool: "need_you" }),
  );
  expect(openAsks(state, botId).map(({ id, cards }) => [id, cards.length])).toEqual([["questions", 2]]);
});

test("a later item joins the open question once, in the card and in the chat", () => {
  const helper = { worker: "sol", workId: "job-1" } as Asker;
  const state = replay(
    asks("reference", reference, ["Quill"]),
    joined(["Ostra", "quill"], helper),
    joined(["Vell"], helper),
  );
  const { waiter } = state.cards.reference!;
  expect(waitingOn(waiter)).toEqual(["Quill", "Ostra", "Vell"]);
  expect(askersOf(waiter)).toEqual([helper]);
  const item = state.bots[botId]!.items[0]!;
  expect(item.kind === "card" && item.waiter).toEqual(waiter);
});

test("nothing joins a question he already answered", () => {
  const state = replay(
    asks("reference", reference, ["Quill"]),
    {
      type: "card.closed",
      botId,
      itemId: "reference",
      close: {
        status: "answered",
        by: "you",
        why: "answer",
        via: "web",
        commandId: "answer-1",
        answer: { type: "values", values: { answer: "Rowan Vale" } },
      },
    },
    joined(["Ostra"]),
  );
  expect(waitingOn(state.cards.reference!.waiter)).toEqual(["Quill"]);
});

test("the phone sounds for the first question only, and shows the one on top of the card", () => {
  const first = replay(asks("compete", compete, ["Halden"]));
  const both = replay(
    asks("compete", compete, ["Halden"]),
    asks("reference", reference, ["Quill", "Ostra"], { quiet: true } as Partial<CardWaiter>),
  );
  const notice = (state: AppState) => noticesOf(state, "ledger", 5000, 0).bots[0]!;
  expect(notice(both).loudAt).toBe(notice(first).loudAt);
  expect(notice(both).lines.at(-1)?.text).toBe("Who can be your reference?");
  const { id } = openQuestions(both, botId)[0]!;
  expect(notice(both).path).toBe(`/b/${botId}?item=${id}`);
});

test("only a card with one answer field is a question", () => {
  expect(questionOf(reference)).toEqual({
    prompt: "Who can be your reference?",
    hint: "Name and how they know you",
    options: [],
  });
  const form: Card = {
    type: "dynamic",
    title: "Your trip",
    blocks: [{ type: "text_input", id: "city", label: "City", required: true, multiline: false }],
    submit: "Send",
    dismiss: "Not now",
  };
  expect(questionOf(form)).toBeNull();
});

test("a long list of waiting names stays one short line", () => {
  expect(waitingLine([])).toBe("");
  expect(waitingLine(["A", "B", "C", "D"])).toBe("for A, B, C and D");
  expect(waitingLine(["A", "B", "C", "D", "E"])).toBe("for A, B, C and 2 more");
});
