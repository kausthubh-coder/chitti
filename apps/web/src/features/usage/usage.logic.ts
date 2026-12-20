import { usageWindowPace } from "@chitti/core/usage.logic";
export function compactTokens(n: number) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}K`;
  return String(Math.round(n));
}

export function resetLabel(at: number | null, now: number) {
  if (!at) return "";
  const d = new Date(at);
  if (at - now < 86_400_000 && d.getDate() === new Date(now).getDate())
    return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return d.toLocaleDateString("en-US", { weekday: "short" });
}

export function range(low: number, high: number) {
  const a = Math.round(low);
  const b = Math.round(high);
  return a === b ? `${a}%` : `${a}–${b}%`;
}

export function heatLevels(days: readonly number[]) {
  const max = Math.max(1, ...days);
  return days.map((d) => (d <= 0 ? 0 : Math.round(15 + (70 * d) / max)));
}

type WaitRow = { span: string; label: string; detail: boolean; stats: { median: number } | null };

export function waitSections<Row extends WaitRow>(rows: readonly Row[]) {
  const sections: { total: Row; parts: (Row & { share: number })[] }[] = [];
  for (const row of rows) {
    if (!row.detail) sections.push({ total: row, parts: [] });
    else sections.at(-1)?.parts.push({ ...row, share: 0 });
  }
  return sections.map(({ total, parts }) => {
    if (!parts.some(({ stats }) => stats)) return { total, parts: [] };
    const whole = total.stats?.median || Math.max(...parts.map(({ stats }) => stats?.median ?? 0)) || 1;
    return {
      total,
      parts: parts.map((part) => ({
        ...part,
        share: Math.min(100, Math.round(((part.stats?.median ?? 0) / whole) * 100)),
      })),
    };
  });
}

export type PlanWindow = { id: string; label: string; usedPercent: number; resetsAt: number | null };

export function weeklyPace(windows: readonly PlanWindow[], now: number) {
  let most: { window: PlanWindow; elapsed: number; excess: number } | null = null;
  for (const window of windows) {
    const { usedPercent, resetsAt, label } = window;
    if (
      !label.startsWith("weekly") ||
      !resetsAt ||
      resetsAt <= now ||
      !Number.isFinite(usedPercent) ||
      usedPercent <= 0
    )
      continue;
    const progress = usageWindowPace(resetsAt, label, now);
    if (progress === null) continue;
    const elapsed = Math.round(progress * 100);
    const excess = Math.round(usedPercent) - elapsed;
    if (excess > 0 && (!most || excess > most.excess)) most = { window, elapsed, excess };
  }
  return most;
}
