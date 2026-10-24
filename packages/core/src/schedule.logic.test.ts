import { expect, test } from "bun:test";
import { describeSchedule, isDue, nextRun } from "./schedule.logic.ts";

const local = (y: number, mo: number, d: number, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();

test("a weekday routine skips the weekend", () => {
  const weekdays = { kind: "weekly" as const, time: "16:00", days: [1, 2, 3, 4, 5] };
  expect(nextRun(weekdays, local(2026, 10, 23, 17, 0))).toBe(local(2026, 10, 26, 16, 0));
  expect(nextRun(weekdays, local(2026, 10, 23, 15, 59))).toBe(local(2026, 10, 23, 16, 0));
});

test("a monthly routine fires on its day, and a routine is due once its next run has passed", () => {
  const monthly = { kind: "monthly" as const, time: "09:00", day: 1 };
  expect(nextRun(monthly, local(2026, 10, 24))).toBe(local(2026, 11, 1, 9, 0));
  const daily = { kind: "weekly" as const, time: "07:00", days: [0, 1, 2, 3, 4, 5, 6] };
  expect(isDue(daily, local(2026, 10, 23, 7, 0), 0, local(2026, 10, 24, 6, 59))).toBe(false);
  expect(isDue(daily, local(2026, 10, 23, 7, 0), 0, local(2026, 10, 24, 7, 0))).toBe(true);
});

test("schedules read the way the lab writes them", () => {
  expect(describeSchedule({ kind: "weekly", time: "07:00", days: [0, 1, 2, 3, 4, 5, 6] })).toBe("Every day at 7:00 AM");
  expect(describeSchedule({ kind: "weekly", time: "16:00", days: [5, 1, 3, 2, 4] })).toBe("Weekdays at 4:00 PM");
  expect(describeSchedule({ kind: "monthly", time: "09:30", day: 1 })).toBe("1st of each month at 9:30 AM");
});
