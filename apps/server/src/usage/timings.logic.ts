import type { ReplyTiming, TimingClient, TimingRoute, TimingSpan } from "@chitti/core/protocol";
import type { TimingSummary } from "@chitti/core/timings.logic";

export const DAY_MS = 86_400_000;

export type RecordedTiming = {
  at: number;
  client: TimingClient;
  route: TimingRoute;
  span: TimingSpan;
  ms: number;
};

export function startReply(messageId: string, acceptedAt: number, wallNow: number, startedAt: number) {
  let streamed = false;
  return {
    firstStream(harnessAt: number, firstTextAt: number): ReplyTiming | null {
      if (streamed) return null;
      streamed = true;
      return {
        messageId,
        queue: Math.max(0, wallNow - acceptedAt),
        start: harnessAt - startedAt,
        text: firstTextAt - harnessAt,
      };
    },
  };
}

export function summarizeTimings(rows: RecordedTiming[], now: number): TimingSummary[] {
  const groups = new Map<string, { rows: number[]; summary: TimingSummary }>();
  for (const row of rows) {
    const age = now - row.at;
    if (age < 0 || age > 7 * DAY_MS) continue;
    for (const days of [1, 7] as const) {
      if (age > days * DAY_MS) continue;
      const key = [days, row.client, row.route, row.span].join(":");
      const group = groups.get(key);
      if (group) group.rows.push(row.ms);
      else
        groups.set(key, {
          rows: [row.ms],
          summary: { days, client: row.client, route: row.route, span: row.span, count: 0, median: 0, p90: 0 },
        });
    }
  }
  return [...groups.values()].map(({ rows, summary }) => {
    rows.sort((a, b) => a - b);
    const n = rows.length;
    return {
      ...summary,
      count: n,
      median: (rows[Math.floor((n - 1) / 2)]! + rows[Math.floor(n / 2)]!) / 2,
      p90: rows[Math.ceil(n * 0.9) - 1]!,
    };
  });
}
