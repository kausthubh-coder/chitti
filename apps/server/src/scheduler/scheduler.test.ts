import { expect, test } from "bun:test";
import { tidyDue } from "./scheduler.ts";

test("the tidy runs once a night, after 3 AM", () => {
  const night = new Date(2026, 9, 24, 3, 0);
  expect(tidyDue(null, night)).toBe(true);
  expect(tidyDue(night.toDateString(), new Date(2026, 9, 24, 15, 0))).toBe(false);
  expect(tidyDue(new Date(2026, 9, 23).toDateString(), new Date(2026, 9, 24, 2, 59))).toBe(false);
});
