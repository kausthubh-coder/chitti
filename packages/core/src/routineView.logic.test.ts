import { expect, test } from "bun:test";
import type { Routine, RoutineRun } from "./protocol.ts";
import { lastRun, nextLine, runResult, toggleDay } from "./routineView.logic.ts";
import { emptyState } from "./state.logic.ts";

const now = new Date(2026, 11, 21, 12, 0).getTime();
const routine: Routine = {
  id: "r1",
  botId: "school",
  title: "Check Moodle",
  prompt: "Look for new assignments",
  schedule: { kind: "weekly", time: "16:00", days: [1, 2, 3, 4, 5] },
  enabled: true,
  createdAt: 0,
  lastRunAt: new Date(2026, 11, 18, 16, 0).getTime(),
};
const run: RoutineRun = {
  id: "run1",
  routineId: "r1",
  botId: "school",
  title: "Check Moodle",
  causes: [],
  startedAt: now,
  steps: [{ at: now, summary: "Found Problem Set 5, due Jan 14." }],
  outcome: { status: "done", reason: "The bot finished the run.", at: now },
};

test("a routine says when it runs next, and that a paused one won't", () => {
  expect(nextLine(routine, now)).toBe("Next: Today, 4:00 PM");
  expect(nextLine({ ...routine, enabled: false }, now)).toBe("Paused. It won't run until you turn it on.");
  expect(nextLine({ ...routine, schedule: { kind: "webhook" } }, now)).toBe("It runs when that happens.");
});

test("a failed run wins over the time of the last one", () => {
  expect(lastRun(emptyState(), routine, now)).toEqual({ text: "Last ran Friday, 4:00 PM", failed: false });
  const failedRuns = {
    x: {
      kind: "routine" as const,
      id: "x",
      botId: "school",
      routineId: "r1",
      title: "",
      at: now,
      reason: "Duo timed out.",
    },
  };
  expect(lastRun({ ...emptyState(), failedRuns }, routine, now)).toEqual({
    text: "Today: Duo timed out.",
    failed: true,
  });
  expect(lastRun(emptyState(), { ...routine, lastRunAt: null }, now)).toBeNull();
});

test("a finished run shows what the bot said, and a failed one why", () => {
  expect(runResult(run)).toEqual({ text: "Found Problem Set 5, due Jan 14.", failed: false });
  expect(runResult({ ...run, outcome: null }).text).toBe("Running now");
  expect(runResult({ ...run, outcome: { status: "failed", reason: "Duo timed out.", at: now } })).toEqual({
    text: "Duo timed out.",
    failed: true,
  });
});

test("the last day of a routine can't be taken off", () => {
  const sundays = { kind: "weekly" as const, time: "20:00", days: [0] };
  expect(toggleDay(sundays, 0)).toEqual(sundays);
  expect(toggleDay(sundays, 3)).toEqual({ ...sundays, days: [0, 3] });
});
