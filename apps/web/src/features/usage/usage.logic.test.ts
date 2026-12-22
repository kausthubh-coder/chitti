import { expect, test } from "bun:test";
import { movedTo, resetLabel, weeklyUse, windowWords } from "./usage.logic.ts";

test("a dragged plan lands where it was dropped, and never outside the list", () => {
  expect(movedTo(["a", "b", "c"], "a", 1)).toEqual(["b", "a", "c"]);
  expect(movedTo(["a", "b", "c"], "c", 0)).toEqual(["c", "a", "b"]);
  expect(movedTo(["a", "b", "c"], "a", 9)).toEqual(["b", "c", "a"]);
  expect(movedTo(["a", "b"], "a", -1)).toEqual(["a", "b"]);
});

test("limits read as sentences, and Settings shows the week", () => {
  expect(["weekly", "weekly Opus", "5-hour", "monthly"].map(windowWords)).toEqual([
    "of the week",
    "of the week for Opus",
    "of these 5 hours",
    "of the monthly limit",
  ]);
  const window = { id: "1", usedPercent: 61.6, resetsAt: null };
  expect(
    weeklyUse([
      { ...window, label: "5-hour" },
      { ...window, label: "weekly" },
    ]),
  ).toBe(62);
  expect(weeklyUse([])).toBeNull();
});

test("a reset today shows the time, a later one the day", () => {
  const now = new Date(2026, 11, 21, 10, 0).getTime();
  expect(resetLabel(new Date(2026, 11, 21, 14, 40).getTime(), now)).toBe("2:40 PM");
  expect(resetLabel(new Date(2026, 11, 24, 9, 0).getTime(), now)).toBe("Thu");
  expect(resetLabel(null, now)).toBe("");
});
