import { expect, test } from "bun:test";
import { type ChittiEvent, type EventBody, TEAM } from "@chitti/core/protocol";
import { applyEvent, emptyState } from "@chitti/core/state.logic";
import { catchUp, lostSession, seenNow, sessionReason } from "./session.logic.ts";

test("a new session is 'first' only when the bot never had one on that harness", () => {
  expect(sessionReason(undefined)).toBe("first");
  expect(sessionReason({ session: "s", startedAt: 0, lastTurnAt: 0, usedTokens: 0, windowTokens: null })).toBe("lost");
});

test("only a missing conversation counts as a lost session", () => {
  expect(lostSession("No conversation found with session ID: 1234")).toBe(true);
  expect(lostSession("API Error: 529 overloaded")).toBe(false);
  expect(lostSession(null)).toBe(false);
});

test("a resumed session gets the facts and instructions that changed since it last looked", () => {
  let seq = 0;
  let state = emptyState();
  const apply = (body: EventBody) => {
    state = applyEvent(state, { ...body, seq: ++seq, at: 0 } as ChittiEvent);
  };
  apply({
    type: "bot.created",
    bot: {
      id: "school",
      color: "blue",
      blob: 0,
      about: "",
      task: "",
      apps: [],
      skills: [],
      createdAt: 0,
    },
  });
  apply({
    type: "fact.added",
    fact: { id: "f1", scope: TEAM, text: "He lives in Eastern time.", source: "he said it", at: 0, pinned: false },
  });
  const seen = seenNow(state, "school");
  expect(catchUp(state, "school", seen)).toBe("");

  apply({
    type: "fact.added",
    fact: { id: "f2", scope: "school", text: "Quizzes close Friday at noon.", source: "Moodle", at: 0, pinned: false },
  });
  apply({ type: "bot.updated", botId: "school", patch: { instructions: "Keep reports to two lines." } });
  const memory =
    "\n\nNew in memory since last turn (these replace earlier versions of the same ids):\n- [f2] Quizzes close Friday at noon. (scope: school; source: Moodle; date: 1970-01-01)";
  expect(catchUp(state, "school", seen)).toBe(
    `${memory}\n\nYour instructions changed. They now read:\nKeep reports to two lines.`,
  );
  expect(catchUp(state, "school", seenNow(state, "school"))).toBe("");

  const afterRestart = catchUp(state, "school", undefined);
  expect(afterRestart).toContain("[f1] He lives in Eastern time.");
  expect(afterRestart).toContain("[f2] Quizzes close Friday at noon.");
  expect(afterRestart).not.toContain("Your instructions changed");
});

test("a resumed manager notices its role changing while a worker sees only access changes", () => {
  const state = applyEvent(emptyState(), {
    type: "bot.created",
    seq: 1,
    at: 1,
    bot: { id: "travel", color: "blue", blob: 1, about: "", task: "", apps: [], skills: [], createdAt: 1 },
  });
  const before = seenNow(state, "travel", 100);
  const next = applyEvent(state, {
    type: "bot.updated",
    seq: 2,
    at: 2,
    botId: "travel",
    patch: { primary: true, apps: ["plugin.handoff"] },
  });
  expect(catchUp(next, "travel", before, 101)).toContain("You are the primary bot.");
  expect(catchUp(next, "travel", before, 101, "worker")).not.toContain("primary bot");
  expect(catchUp(next, "travel", before, 101, "worker")).toContain("Check your tools");
  expect(catchUp(state, "travel", seenNow(next, "travel", 101), 102)).toContain("no longer the primary bot");
  expect(catchUp(next, "travel", seenNow(next, "travel", 101), 102)).toBe("");
});
