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
