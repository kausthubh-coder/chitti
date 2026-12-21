import { expect, test } from "bun:test";
import { type ChittiEvent, type EventBody, TEAM } from "@chitti/core/protocol";
import { applyEvent, emptyState } from "@chitti/core/state.logic";
import { catchUp, lostSession, seenNow, sessionReason } from "./session.logic.ts";

test("a resumed manager and worker hear the new job, changed tools and a later removal once", () => {
  const before = applyEvent(emptyState(), {
    type: "bot.created",
    seq: 1,
    at: 1,
    bot: {
      id: "school",
      color: "teal",
      blob: 2,
      about: "Track my CS homework.",
      task: "",
      apps: [],
      skills: [],
      createdAt: 1,
    },
  });
  const changed = applyEvent(before, {
    type: "bot.updated",
    seq: 2,
    at: 2,
    botId: "school",
    patch: { about: "Track internship applications.", screenAccess: { browser: true, mac: false, downloads: "deny" } },
  });
  const cleared = applyEvent(changed, {
    type: "bot.updated",
    seq: 3,
    at: 3,
    botId: "school",
    patch: { about: "" },
  });
  for (const role of ["manager", "worker"] as const) {
    const note = catchUp(changed, "school", seenNow(before, "school", 1), 2, role);
    expect(note).toContain("Track internship applications.");
    expect(note).not.toContain("CS homework");
    expect(note).toContain("Mac apps are off");
    expect(note).toContain("Do not download");
    expect(catchUp(changed, "school", seenNow(changed, "school", 2), 3, role)).toBe("");
    expect(catchUp(cleared, "school", seenNow(changed, "school", 2), 3, role)).toContain("job description was cleared");
  }
});

test("a running bot hears once that he now lets it submit forms without a card", () => {
  const before = applyEvent(emptyState(), {
    type: "bot.created",
    seq: 1,
    at: 1,
    bot: {
      id: "career-ops",
      color: "teal",
      blob: 2,
      about: "Apply to jobs.",
      task: "",
      apps: [],
      skills: [],
      createdAt: 1,
    },
  });
  const allowed = applyEvent(before, {
    type: "bot.updated",
    seq: 2,
    at: 2,
    botId: "career-ops",
    patch: { screenAccess: { browser: true, mac: true, downloads: "allow", forms: "allow" } },
  });
  const note = catchUp(allowed, "career-ops", seenNow(before, "career-ops", 1), 2, "manager");
  expect(note).toContain(
    "He lets this bot submit forms and share its own files without asking, in a chat he started. Still call request_approval with the exact screen_action for each one: Chitti approves it itself and tells you to call perform_screen_approval. Payments, purchases, sends, posts and deletes still wait for him.",
  );
  expect(catchUp(allowed, "career-ops", seenNow(allowed, "career-ops", 2), 3, "manager")).toBe("");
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
