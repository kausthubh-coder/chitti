import { expect, test } from "bun:test";
import type { AppState, ChittiEvent, EventBody } from "@chitti/core/protocol";
import { applyEvent, emptyState } from "@chitti/core/state.logic";
import {
  changedInstructions,
  fingerprint,
  jobOpen,
  lostSession,
  nearlyFull,
  othersWorking,
  sessionReason,
  staleCards,
  type Told,
} from "./session.logic.ts";

const HOUR = 3_600_000;

function play(at: number, bodies: EventBody[]): AppState {
  return bodies.reduce(
    (state, body) => applyEvent(state, { ...body, seq: state.seq + 1, at } as ChittiEvent),
    emptyState(),
  );
}

const bot = (id: string): EventBody => ({
  type: "bot.created",
  bot: { id, color: "teal", blob: 2, about: "", task: "", apps: [], skills: [], createdAt: 1 },
});

const card = (at: number): EventBody => ({
  type: "item.added",
  item: {
    kind: "card",
    id: "uploads",
    botId: "jobs",
    at,
    answer: null,
    waiter: { kind: "message" },
    card: {
      type: "question",
      prompt: "Uploads are broken. Apply by hand?",
      options: [
        { key: "A", label: "Yes" },
        { key: "B", label: "Wait" },
      ],
    },
  },
});

test("a new session is 'first' only when the bot never had one on that harness", () => {
  expect(sessionReason(undefined)).toBe("first");
  expect(sessionReason({ session: "s", startedAt: 0, lastTurnAt: 0, usedTokens: 0, windowTokens: null })).toBe("lost");
});

test("only a missing conversation counts as a lost session", () => {
  expect(lostSession("No conversation found with session ID: 1234")).toBe(true);
  expect(lostSession("API Error: 529 overloaded")).toBe(false);
  expect(lostSession(null)).toBe(false);
});

test("a chat shortens while quiet only from 70% of its working window, and never when small", () => {
  expect(nearlyFull({ usedTokens: 279_000, windowTokens: 1_000_000 })).toBe(false);
  expect(nearlyFull({ usedTokens: 280_000, windowTokens: 1_000_000 })).toBe(true);
  expect(nearlyFull({ usedTokens: 139_000, windowTokens: 200_000 })).toBe(false);
  expect(nearlyFull({ usedTokens: 140_000, windowTokens: 200_000 })).toBe(true);
  expect(nearlyFull({ usedTokens: 50_000, windowTokens: null })).toBe(false);
});

test("a session hears changed standing instructions and role once, and nothing when both are the same", () => {
  const told: Told = {
    session: "s",
    botId: "jobs",
    thread: "manager",
    standing: fingerprint("Be brief."),
    role: fingerprint("Apply to jobs."),
    seq: 1,
    at: 1,
  };
  expect(changedInstructions(told, "Be brief.", "Apply to jobs.")).toBe("");
  expect(changedInstructions(told, "Be brief.", "Track flights.")).toBe(
    "\n\nYour instructions changed. They now read:\nTrack flights.",
  );
  expect(changedInstructions(told, "Be clear.", "Apply to jobs.")).toBe(
    "\n\nYour standing instructions changed. They now read:\nBe clear.",
  );
  expect(changedInstructions(null, "Be clear.", "Apply to jobs.")).toBe(
    "\n\nYour standing instructions changed. They now read:\nBe clear.",
  );
});

test("a question that has waited for hours is named with its id, and a fresh one is not", () => {
  const state = play(HOUR, [bot("jobs"), card(HOUR)]);
  expect(staleCards(state, "jobs", 2 * HOUR)).toBe("");
  expect(staleCards(state, "jobs", 5 * HOUR)).toBe(
    '\n[He still sees your card from Jan 1 at 1:00 AM: "Uploads are broken. Apply by hand?". If any of it is no longer true, call close_card with uploads.]',
  );
  expect(jobOpen(state, "jobs")).toBe(true);
});

test("a bot hears which other bots are working now, and nothing when none are", () => {
  const base = [bot("jobs"), bot("career"), bot("mail")];
  expect(othersWorking(play(1, base), "jobs")).toBe("");
  const state = play(1, [
    ...base,
    { type: "work.started", botId: "career", workId: "w1", task: "Resubmit the Acme application", worker: "sol" },
  ]);
  expect(othersWorking(state, "jobs")).toBe(
    '\n[Other bots working right now: career on "Resubmit the Acme application"]',
  );
  expect(othersWorking(state, "career")).toBe("");
});
