import { expect, test } from "bun:test";
import { untilLabel } from "./memory.logic.ts";

const fact = (until?: number | null) => ({
  id: "a",
  scope: "school",
  text: "HW17 due",
  source: "Moodle",
  at: 0,
  pinned: false,
  until,
});

test("a fact's end date reads as until before it passes and ended after", () => {
  const due = new Date(2026, 9, 26, 23, 59).getTime();
  expect(untilLabel(fact(due), new Date(2026, 9, 25).getTime())).toBe(" · until Oct 26");
  expect(untilLabel(fact(due), new Date(2026, 9, 28).getTime())).toBe(" · ended Oct 26");
  expect(untilLabel(fact(), 0)).toBe("");
  expect(untilLabel(fact(null), 0)).toBe("");
});
