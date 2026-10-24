export type Sample = { at: number; usedPercent: number; resetsAt: number | null; lastSeen?: number };
export type Activity = { who: string; start: number; end: number };

export const SURE_FRACTION = 0.9;

export type Share = {
  mine: number;
  friend: number;
  unknown: number;
  byWho: Record<string, number>;
};

function overlap(a: Activity, start: number, end: number) {
  return Math.max(0, Math.min(a.end, end) - Math.max(a.start, start));
}

function coverage(activity: readonly Activity[], start: number, end: number) {
  const pieces = activity
    .map((a) => [Math.max(a.start, start), Math.min(a.end, end)] as const)
    .filter(([s, e]) => e > s)
    .sort((x, y) => x[0] - y[0]);
  let covered = 0;
  let cursor = start;
  for (const [s, e] of pieces) {
    const from = Math.max(s, cursor);
    if (e > from) covered += e - from;
    cursor = Math.max(cursor, e);
  }
  return end > start ? covered / (end - start) : 0;
}

export function currentWindow(samples: readonly Sample[]): Sample[] {
  const last = samples.at(-1);
  if (!last) return [];
  const out: Sample[] = [];
  for (let i = samples.length - 1; i >= 0; i--) {
    const s = samples[i]!;
    if (s.resetsAt !== last.resetsAt) break;
    out.unshift(s);
  }
  return out;
}

export function attribute(samples: readonly Sample[], activity: readonly Activity[]): Share {
  const share: Share = { mine: 0, friend: 0, unknown: 0, byWho: {} };
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1]!;
    const b = samples[i]!;
    const rise = b.usedPercent - a.usedPercent;
    if (rise <= 0) continue;
    const start = Math.max(a.at, a.lastSeen ?? a.at);
    const f = coverage(activity, start, b.at);
    if (f === 0) share.friend += rise;
    else if (f >= SURE_FRACTION) {
      share.mine += rise;
      const weights = new Map<string, number>();
      for (const act of activity) {
        const o = overlap(act, start, b.at);
        if (o > 0) weights.set(act.who, (weights.get(act.who) ?? 0) + o);
      }
      const total = [...weights.values()].reduce((x, y) => x + y, 0);
      for (const [who, w] of weights) share.byWho[who] = (share.byWho[who] ?? 0) + (rise * w) / total;
    } else share.unknown += rise;
  }
  return share;
}

export function pace(resetsAt: number | null, windowMins: number, now: number) {
  if (!resetsAt) return null;
  const length = windowMins * 60_000;
  return Math.min(1, Math.max(0, 1 - (resetsAt - now) / length));
}
