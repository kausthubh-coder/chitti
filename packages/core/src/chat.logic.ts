import type { Step } from "./protocol.ts";

export function stepsLine(steps: readonly Step[]): string {
  const titles = steps.map((s) => s.title.trim()).filter(Boolean);
  if (titles.length === 0) return "Working";
  const lower = (t: string) => (/^[A-Z][a-z]/.test(t) ? t[0]!.toLowerCase() + t.slice(1) : t);
  if (titles.length <= 2) return titles.map((t, i) => (i === 0 ? t : lower(t))).join(", ");
  return `${titles[0]}, ${lower(titles.at(-1)!)} and ${titles.length - 2} more`;
}

export type DayGroup<T> = { label: string; items: T[] };

export function dayLabel(at: number, now: number): string {
  const day = (t: number) => new Date(t).toDateString();
  if (day(at) === day(now)) return "Today";
  if (day(at) === day(now - 86_400_000)) return "Yesterday";
  return new Date(at).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

export function timeLabel(at: number, now: number): string {
  if (now - at < 60_000) return "now";
  const d = new Date(at);
  if (d.toDateString() === new Date(now).toDateString())
    return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(/\s?[AP]M$/, "");
  if (now - at < 6 * 86_400_000) return d.toLocaleDateString("en-US", { weekday: "short" });
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
