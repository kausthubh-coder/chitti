import { expect, test } from "bun:test";
import { openLedger } from "./ledger.ts";
import { DAY_MS, startReply } from "./timings.logic.ts";

test("usage groups persisted spans by route, client and window and computes exact percentiles", () => {
  const ledger = openLedger(":memory:");
  const now = 10 * DAY_MS;
  const add = (
    ms: number,
    at: number,
    client: "web" | "android" = "web",
    route: "local" | "tailscale" | "access" = "local",
  ) => {
    const report = { type: "timings", id: crypto.randomUUID(), client, samples: [{ span: "open", ms }] } as const;
    const batch = { ...report, samples: [...report.samples] };
    ledger.addTimings(batch, route, at);
    ledger.addTimings(batch, route, at);
  };
  try {
    add(888, now - 7 * DAY_MS - 1);
    add(30, now - 7 * DAY_MS);
    for (const ms of [10, 1, 3, 4, 6, 5, 2, 8, 9, 7]) add(ms, now - DAY_MS);
    add(100, now, "android");
    add(200, now, "web", "tailscale");
    add(300, now, "web", "access");
    add(999, now + 1);
    expect(ledger.timings(now)).toEqual(
      expect.arrayContaining([
        { days: 1, client: "web", route: "local", span: "open", count: 10, median: 5.5, p90: 9 },
        { days: 7, client: "web", route: "local", span: "open", count: 11, median: 6, p90: 10 },
        ...([1, 7] as const).flatMap((days) => [
          { days, client: "android", route: "local", span: "open", count: 1, median: 100, p90: 100 },
          { days, client: "web", route: "tailscale", span: "open", count: 1, median: 200, p90: 200 },
          { days, client: "web", route: "access", span: "open", count: 1, median: 300, p90: 300 },
        ]),
      ]),
    );
    expect(ledger.timings(now)).toHaveLength(8);
  } finally {
    ledger.close();
  }
});

test("a turn reports its queue, setup and first text once, across startup retries", () => {
  const reply = startReply("user-message", 100, 175, 50);
  expect(reply.firstStream(80, 125)).toEqual({ messageId: "user-message", queue: 75, start: 30, text: 45 });
  expect(reply.firstStream(180, 195)).toBeNull();
});
