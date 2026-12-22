export function resetLabel(at: number | null, now: number) {
  if (!at) return "";
  const d = new Date(at);
  if (at - now < 86_400_000 && d.getDate() === new Date(now).getDate())
    return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return d.toLocaleDateString("en-US", { weekday: "short" });
}

export type PlanWindow = { id: string; label: string; usedPercent: number; resetsAt: number | null };

export function movedTo(ids: readonly string[], id: string, to: number): string[] {
  const rest = ids.filter((other) => other !== id);
  rest.splice(Math.max(0, Math.min(rest.length, to)), 0, id);
  return rest;
}

export function weeklyUse(windows: readonly PlanWindow[]): number | null {
  const weekly = windows.find(({ label }) => label.startsWith("weekly"));
  return weekly ? Math.round(weekly.usedPercent) : null;
}

export function windowWords(label: string): string {
  const hours = /^(\d+)-hour$/.exec(label)?.[1];
  if (hours) return `of these ${hours} hours`;
  if (label.startsWith("weekly")) return `of the week${label.length > 6 ? ` for ${label.slice(7)}` : ""}`;
  return `of the ${label} limit`;
}
