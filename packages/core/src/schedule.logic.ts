import type { Schedule, Trigger } from "./protocol.ts";
import { describeWatch, isWatch } from "./signals.logic.ts";

const MINUTE = 60_000;

const two = (n: number) => `${n}`.padStart(2, "0");

export function localTime(at: number): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
}

export function fromLocalTime(time: string): number {
  const [year, month, day, hour, minute] = time.split(/[-T:]/).map(Number);
  return new Date(year!, month! - 1, day!, hour!, minute!).getTime();
}

function at(date: Date, time: string) {
  const [h, m] = time.split(":").map(Number);
  const d = new Date(date);
  d.setHours(h!, m!, 0, 0);
  return d;
}

export function nextRun(schedule: Schedule, after: number, countedFrom = after): number | null {
  if (schedule.kind === "once") {
    const time = fromLocalTime(schedule.at);
    return time > after ? time : null;
  }
  if (schedule.kind === "every") {
    const step = schedule.minutes * MINUTE;
    const time = countedFrom + (Math.floor((after - countedFrom) / step) + 1) * step;
    return schedule.until && time > fromLocalTime(schedule.until) ? null : time;
  }
  const start = new Date(after);
  for (let i = 0; i < 400; i++) {
    const day = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const candidate = at(day, schedule.time);
    if (candidate.getTime() <= after) continue;
    if (schedule.kind === "weekly" && schedule.days.includes(candidate.getDay())) return candidate.getTime();
    if (schedule.kind === "monthly" && candidate.getDate() === schedule.day) return candidate.getTime();
  }
  throw new Error("schedule never fires");
}

export function isDue(schedule: Schedule, lastRunAt: number | null, createdAt: number, now: number) {
  const next = nextRun(schedule, lastRunAt ?? createdAt);
  return next !== null && next <= now;
}

export const restAfterRun = (schedule: Trigger) => (schedule.kind === "every" ? (schedule.minutes * MINUTE) / 2 : 0);

export function scheduleProblem(schedule: Trigger, now: number, before?: Trigger): string | null {
  if (schedule.kind === "once")
    return fromLocalTime(schedule.at) > now ? null : "That time has passed. Pick a later one.";
  if (schedule.kind !== "every" || !schedule.until) return null;
  const countsOn = before?.kind === "every" && before.minutes === schedule.minutes;
  const first = countsOn ? now : now + schedule.minutes * MINUTE;
  return fromLocalTime(schedule.until) > first ? null : "It would end before it runs. Pick a later end.";
}

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function clockLabel(time: string) {
  const [h, m] = time.split(":").map(Number);
  const hour = h! % 12 === 0 ? 12 : h! % 12;
  return `${hour}:${String(m).padStart(2, "0")} ${h! < 12 ? "AM" : "PM"}`;
}

const ordinal = (n: number) =>
  `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;

export function describeTrigger(trigger: Trigger): string {
  if (trigger.kind === "webhook") return "When a webhook arrives";
  return isWatch(trigger) ? describeWatch(trigger) : describeSchedule(trigger);
}

export function everyWords(minutes: number): string {
  if (minutes === 60) return "Every hour";
  return minutes % 60 ? `Every ${minutes} minutes` : `Every ${minutes / 60} hours`;
}

function describeLocalTime(time: string): string {
  const day = new Date(fromLocalTime(`${time.slice(0, 10)}T12:00`));
  const date = day.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  return `${date} at ${clockLabel(time.slice(11))}`;
}

function describeSchedule(schedule: Schedule): string {
  if (schedule.kind === "once") return `Once, on ${describeLocalTime(schedule.at)}`;
  if (schedule.kind === "every")
    return `${everyWords(schedule.minutes)}${schedule.until ? `, until ${describeLocalTime(schedule.until)}` : ""}`;
  const time = clockLabel(schedule.time);
  if (schedule.kind === "monthly") return `${ordinal(schedule.day)} of each month at ${time}`;
  const days = [...schedule.days].sort();
  if (days.length === 7) return `Every day at ${time}`;
  if (days.join() === "1,2,3,4,5") return `Weekdays at ${time}`;
  if (days.join() === "0,6") return `Weekends at ${time}`;
  return `${days.map((d) => DAY_NAMES[d]).join(", ")} at ${time}`;
}
