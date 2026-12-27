import { expect, test } from "bun:test";
import type { Routine, RoutineRun } from "./protocol.ts";
import {
  dayOptions,
  everyOptions,
  hasEnded,
  lastRun,
  nextLine,
  runResult,
  toggleDay,
  weekFrom,
  whenLine,
} from "./routineView.logic.ts";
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

test("a one-time routine says when it runs, that it ran, and that its time passed", () => {
  const at = new Date(2026, 11, 21, 15, 0).getTime();
  const once: Routine = {
    ...routine,
    schedule: { kind: "once", at: "2026-12-21T15:00" },
    upcoming: { kind: "scheduled", at },
  };
  const state = emptyState();
  expect(nextLine(once, now)).toBe("Next: Today, 3:00 PM");
  expect(whenLine(state, once)).toBe("Once, on Dec 21, 2026 at 3:00 PM");
  expect(nextLine(once, at)).toBe("Due now. It starts as soon as the bot is free.");
  const finished: Routine = { ...once, upcoming: { kind: "finished" } };
  expect(hasEnded(once)).toBe(false);
  expect(hasEnded(finished)).toBe(true);
  expect(whenLine(state, finished)).toBe("Finished · Once, on Dec 21, 2026 at 3:00 PM");
  expect(nextLine(finished, at)).toBe("It has run. Pick a later time to run it again.");
  const active = { run1: { routineId: "r1", botId: "school", title: "Check Moodle" } };
  expect(whenLine({ ...state, activeRoutineRuns: active }, finished)).toStartWith("Running now · ");
  const missed: Routine = { ...once, upcoming: { kind: "missed" } };
  expect(whenLine(state, missed)).toStartWith("Didn't run · ");
  expect(nextLine(missed, at)).toBe("Its time passed while it was paused. Pick a later one.");
  expect(whenLine(state, { ...once, enabled: false })).toStartWith("Paused · ");
});

test("a repeating routine shows its next run from the server and says when it has ended", () => {
  const every: Routine = {
    ...routine,
    schedule: { kind: "every", minutes: 60 },
    upcoming: { kind: "scheduled", at: now + 420_000 },
  };
  expect(nextLine(every, now)).toBe("Next: Today, 12:07 PM");
  expect(nextLine({ ...every, upcoming: null }, now)).toBe("It waits until you resume the bot.");
  expect(nextLine({ ...every, upcoming: { kind: "finished" } }, now)).toBe(
    "It has ended. Pick a later end to start it again.",
  );
});

test("the choices keep a value picked elsewhere", () => {
  expect(everyOptions(60).map(({ label }) => label)).toEqual([
    "Every 15 minutes",
    "Every 30 minutes",
    "Every hour",
    "Every 2 hours",
    "Every 3 hours",
    "Every 4 hours",
    "Every 6 hours",
    "Every 8 hours",
    "Every 12 hours",
  ]);
  expect(everyOptions(45).map(({ value }) => value)).toContain("45");
  const days = dayOptions(now, "2026-12-01");
  expect(days.slice(0, 4)).toEqual([
    { value: "2026-12-01", label: "Tue, Dec 1" },
    { value: "2026-12-21", label: "Today" },
    { value: "2026-12-22", label: "Tomorrow" },
    { value: "2026-12-23", label: "Wed, Dec 23" },
  ]);
  expect(days).toHaveLength(91);
  expect(weekFrom(now)).toBe("2026-12-28T12:00");
});
