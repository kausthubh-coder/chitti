export type PaletteEntry = { key: string; label: string; meta: string; haystack: string };

export function rank<T extends PaletteEntry>(entries: readonly T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return entries.slice(0, 8);
  const words = q.split(/\s+/);
  return entries
    .map((e) => {
      const hay = e.haystack.toLowerCase().split(/[\s,:;!?()]+/);
      const at = words.map((w) => hay.findIndex((h) => h.startsWith(w)));
      if (at.some((i) => i < 0)) return null;
      const score = (e.label.toLowerCase().startsWith(q) ? 0 : 1) + at[0]! / 1000;
      return { e, score };
    })
    .filter((x): x is { e: T; score: number } => x !== null)
    .sort((a, b) => a.score - b.score)
    .map((x) => x.e)
    .slice(0, 8);
}
