import type { Schedule, Trigger } from "./protocol.ts";
import { describeWatch, isWatch } from "./signals.logic.ts";

const DAY = 86_400_000;

function at(date: Date, time: string) {
  const [h, m] = time.split(":").map(Number);
  const d = new Date(date);
  d.setHours(h!, m!, 0, 0);
  return d;
}

export function nextRun(schedule: Schedule, after: number): number {
  const start = new Date(after);
  for (let i = 0; i < 400; i++) {
    const day = new Date(start.getTime() + i * DAY);
    const candidate = at(day, schedule.time);
    if (candidate.getTime() <= after) continue;
    if (schedule.kind === "weekly" && schedule.days.includes(candidate.getDay())) return candidate.getTime();
    if (schedule.kind === "monthly" && candidate.getDate() === schedule.day) return candidate.getTime();
  }
  throw new Error("schedule never fires");
}

export function isDue(schedule: Schedule, lastRunAt: number | null, createdAt: number, now: number) {
  return nextRun(schedule, lastRunAt ?? createdAt) <= now;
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

function describeSchedule(schedule: Schedule): string {
  const time = clockLabel(schedule.time);
  if (schedule.kind === "monthly") return `${ordinal(schedule.day)} of each month at ${time}`;
  const days = [...schedule.days].sort();
  if (days.length === 7) return `Every day at ${time}`;
  if (days.join() === "1,2,3,4,5") return `Weekdays at ${time}`;
  if (days.join() === "0,6") return `Weekends at ${time}`;
  return `${days.map((d) => DAY_NAMES[d]).join(", ")} at ${time}`;
}
