import type { AppState, Routine, RoutineRun, Schedule } from "./protocol.ts";
import { clockLabel, nextRun } from "./schedule.logic.ts";
import { isWatch } from "./signals.logic.ts";

const startOfDay = (at: number) => new Date(at).setHours(0, 0, 0, 0);

export function dayWord(at: number, now: number): string {
  const days = Math.round((startOfDay(at) - startOfDay(now)) / 86_400_000);
  if (days === 0) return "Today";
  if (days === -1) return "Yesterday";
  if (days === 1) return "Tomorrow";
  if (days < 0 && days > -7) return new Date(at).toLocaleDateString("en-US", { weekday: "long" });
  return new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

const clock = (at: number) => {
  const date = new Date(at);
  return clockLabel(`${date.getHours()}:${date.getMinutes()}`);
};

export const dayAndTime = (at: number, now: number) => `${dayWord(at, now)}, ${clock(at)}`;

export const scheduleOf = ({ schedule }: Routine): Schedule | null =>
  schedule.kind === "webhook" || isWatch(schedule) ? null : schedule;

export function nextLine(routine: Routine, now: number): string {
  if (!routine.enabled) return "Paused. It won't run until you turn it on.";
  const schedule = scheduleOf(routine);
  return schedule ? `Next: ${dayAndTime(nextRun(schedule, now), now)}` : "It runs when that happens.";
}

export function lastRun(state: AppState, routine: Routine, now: number): { text: string; failed: boolean } | null {
  const failure = Object.values(state.failedRuns ?? {})
    .filter((run) => run.kind === "routine" && run.routineId === routine.id)
    .sort((a, b) => b.at - a.at)[0];
  if (failure) return { text: `${dayWord(failure.at, now)}: ${failure.reason}`, failed: true };
  return routine.lastRunAt ? { text: `Last ran ${dayAndTime(routine.lastRunAt, now)}`, failed: false } : null;
}

export function runResult({ outcome, steps }: RoutineRun): { text: string; failed: boolean } {
  if (!outcome) return { text: "Running now", failed: false };
  if (outcome.status !== "done") return { text: outcome.reason, failed: outcome.status === "failed" };
  return { text: steps.at(-1)?.summary ?? outcome.reason, failed: false };
}

export function toggleDay(schedule: Extract<Schedule, { kind: "weekly" }>, day: number): Schedule {
  const days = schedule.days.includes(day) ? schedule.days.filter((d) => d !== day) : [...schedule.days, day].sort();
  return days.length ? { ...schedule, days } : schedule;
}
