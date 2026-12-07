const WINDOW_MINS: Record<string, number> = {
  "5-hour": 300,
  weekly: 10_080,
  "weekly Opus": 10_080,
  "weekly Sonnet": 10_080,
};

export function usageWindowPace(resetsAt: number | null, label: string, now: number) {
  if (!resetsAt) return null;
  const length = (WINDOW_MINS[label] ?? 10_080) * 60_000;
  return Math.min(1, Math.max(0, 1 - (resetsAt - now) / length));
}
