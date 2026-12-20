import { expect, test } from "bun:test";
import { compactTokens, heatLevels, range, waitSections, weeklyPace } from "./usage.logic.ts";

test("usage numbers read the way the lab writes them", () => {
  expect(compactTokens(5_200_000)).toBe("5.2M");
  expect(compactTokens(18_400)).toBe("18K");
  expect(range(23.6, 29.2)).toBe("24–29%");
  expect(range(12, 12.2)).toBe("12%");
  expect(heatLevels([0, 50, 100])).toEqual([0, 50, 85]);
});

test("wait times group each step under its action and size it against the whole wait", () => {
  const rows = [
    { span: "open", label: "Open app", detail: false, stats: { median: 400 } },
    { span: "open.connect", label: "Socket connection", detail: true, stats: { median: 100 } },
    { span: "open.sync", label: "Sync reply", detail: true, stats: null },
    { span: "reply", label: "First reply", detail: false, stats: null },
    { span: "reply.queue", label: "Queue wait", detail: true, stats: null },
    { span: "approval", label: "Approval", detail: false, stats: null },
    { span: "approval.close", label: "Answer to close", detail: true, stats: { median: 30 } },
    { span: "approval.receipt", label: "Answer receipt", detail: true, stats: { median: 60 } },
  ];
  expect(
    waitSections(rows).map(({ total, parts }) => [total.span, parts.map(({ span, share }) => [span, share])]),
  ).toEqual([
    [
      "open",
      [
        ["open.connect", 25],
        ["open.sync", 0],
      ],
    ],
    ["reply", []],
    [
      "approval",
      [
        ["approval.close", 50],
        ["approval.receipt", 100],
      ],
    ],
  ]);
});

test("optimization uses the most ahead weekly window and hides stale or unreported limits", () => {
  const now = Date.UTC(2026, 11, 20);
  const weekly = { id: "1", label: "weekly", usedPercent: 63, resetsAt: now + 3.5 * 86400000 };
  const opus = { ...weekly, id: "2", label: "weekly Opus", usedPercent: 84 };
  expect(weeklyPace([weekly, opus], now)).toEqual({ window: opus, elapsed: 50, excess: 34 });
  expect(weeklyPace([opus, weekly], now)).toEqual({ window: opus, elapsed: 50, excess: 34 });
  expect(
    weeklyPace(
      [
        { ...weekly, usedPercent: 50 },
        { ...weekly, resetsAt: null },
        { ...weekly, label: "5-hour" },
        { ...weekly, resetsAt: now - 1 },
        { ...weekly, usedPercent: Number.NaN },
      ],
      now,
    ),
  ).toBeNull();
  expect(weeklyPace([], now)).toBeNull();
});
