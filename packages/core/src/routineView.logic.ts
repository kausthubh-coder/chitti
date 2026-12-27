import type { AppState, Routine, RoutineRun, Schedule } from "./protocol.ts";
import { EVERY_MIN_MINUTES } from "./protocol.ts";
import { clockLabel, describeTrigger, everyWords, fromLocalTime, localTime, nextRun } from "./schedule.logic.ts";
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

export const hasEnded = ({ enabled, upcoming }: Routine) =>
  enabled && (upcoming?.kind === "finished" || upcoming?.kind === "missed");

export const isRunning = (state: AppState, routineId: string) =>
  Object.values(state.activeRoutineRuns ?? {}).some((run) => run.routineId === routineId);

function statusWord(state: AppState, routine: Routine): string | null {
  if (!routine.enabled) return "Paused";
  if (!hasEnded(routine)) return null;
  if (isRunning(state, routine.id)) return "Running now";
  return routine.upcoming?.kind === "missed" ? "Didn't run" : "Finished";
}

export function whenLine(state: AppState, routine: Routine): string {
  const word = statusWord(state, routine);
  return `${word ? `${word} · ` : ""}${describeTrigger(routine.schedule)}`;
}

export function nextLine(routine: Routine, now: number): string {
  if (!routine.enabled) return "Paused. It won't run until you turn it on.";
  const schedule = scheduleOf(routine);
  if (!schedule) return "It runs when that happens.";
  const { upcoming } = routine;
  if (upcoming === null) return "It waits until you resume the bot.";
  if (upcoming?.kind === "missed") return "Its time passed while it was paused. Pick a later one.";
  if (upcoming?.kind === "finished")
    return schedule.kind === "once"
      ? "It has run. Pick a later time to run it again."
      : "It has ended. Pick a later end to start it again.";
  const at = upcoming?.kind === "scheduled" ? upcoming.at : nextRun(schedule, now);
  if (at === null) return "It won't run again.";
  return at > now ? `Next: ${dayAndTime(at, now)}` : "Due now. It starts as soon as the bot is free.";
}

export function everyOptions(minutes: number): { value: string; label: string }[] {
  return [...new Set([EVERY_MIN_MINUTES, 30, 60, 120, 180, 240, 360, 480, 720, minutes])]
    .sort((a, b) => a - b)
    .map((value) => ({ value: `${value}`, label: everyWords(value) }));
}

export function dayOptions(now: number, picked: string): { value: string; label: string }[] {
  const today = new Date(now);
  const days = Array.from({ length: 90 }, (_, i) =>
    localTime(new Date(today.getFullYear(), today.getMonth(), today.getDate() + i, 12).getTime()).slice(0, 10),
  );
  return [...new Set([...days, picked])].sort().map((value) => {
    const at = fromLocalTime(`${value}T12:00`);
    const date = new Date(at).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
    const word = dayWord(at, now);
    return { value, label: word === "Today" || word === "Tomorrow" ? word : date };
  });
}

export const weekFrom = (now: number) => {
  const d = new Date(now);
  return localTime(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7, d.getHours()).getTime());
};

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
