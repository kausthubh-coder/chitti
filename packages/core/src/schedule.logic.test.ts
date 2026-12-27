import { expect, test } from "bun:test";
import { Schedule } from "./protocol.ts";
import {
  describeTrigger,
  fromLocalTime,
  isDue,
  localTime,
  nextRun,
  restAfterRun,
  scheduleProblem,
} from "./schedule.logic.ts";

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
  expect(describeTrigger({ kind: "weekly", time: "07:00", days: [0, 1, 2, 3, 4, 5, 6] })).toBe("Every day at 7:00 AM");
  expect(describeTrigger({ kind: "weekly", time: "16:00", days: [5, 1, 3, 2, 4] })).toBe("Weekdays at 4:00 PM");
  expect(describeTrigger({ kind: "monthly", time: "09:30", day: 1 })).toBe("1st of each month at 9:30 AM");
});

function inZone(zone: string, check: () => void) {
  const before = Intl.DateTimeFormat().resolvedOptions().timeZone;
  process.env.TZ = zone;
  try {
    check();
  } finally {
    process.env.TZ = before;
  }
}
const utc = (text: string) => Date.parse(text);
const HOUR = 3_600_000;

test("a one-time routine has one run, then none", () => {
  const once = { kind: "once" as const, at: "2027-01-14T15:00" };
  const time = local(2027, 1, 14, 15, 0);
  expect(nextRun(once, local(2026, 12, 26))).toBe(time);
  expect(nextRun(once, time - 1)).toBe(time);
  expect(nextRun(once, time)).toBeNull();
  expect(isDue(once, null, local(2026, 12, 26), time - 1)).toBe(false);
  expect(isDue(once, null, local(2026, 12, 26), time)).toBe(true);
  expect(isDue(once, time, 0, time + HOUR)).toBe(false);
  expect(localTime(fromLocalTime(once.at))).toBe(once.at);
});

test("clock changes neither skip nor repeat a one-time routine", () => {
  inZone("America/New_York", () => {
    const skipped = { kind: "once" as const, at: "2027-03-14T02:30" };
    expect(nextRun(skipped, utc("2027-03-14T05:00Z"))).toBe(utc("2027-03-14T07:30Z"));
    expect(nextRun(skipped, utc("2027-03-14T07:30Z"))).toBeNull();
    const repeated = { kind: "once" as const, at: "2027-11-07T01:30" };
    expect(nextRun(repeated, utc("2027-11-07T04:00Z"))).toBe(utc("2027-11-07T05:30Z"));
    expect(nextRun(repeated, utc("2027-11-07T05:30Z"))).toBeNull();
    const after = { kind: "once" as const, at: "2027-03-15T15:00" };
    expect(nextRun(after, utc("2027-03-12T20:00Z"))).toBe(utc("2027-03-15T19:00Z"));
  });
});

test("an hourly routine keeps one real hour between runs through both clock changes", () => {
  inZone("America/New_York", () => {
    const hourly = { kind: "every" as const, minutes: 60 };
    for (const start of ["2027-03-14T05:10Z", "2027-11-07T03:10Z"]) {
      const from = utc(start);
      let at = from;
      for (let i = 1; i <= 6; i++) {
        at = nextRun(hourly, at + 25_000, from)!;
        expect(at).toBe(from + i * HOUR);
      }
    }
  });
});

test("a daily routine set late in the evening still runs on the day the clock jumps", () => {
  inZone("America/New_York", () => {
    const daily = { kind: "weekly" as const, time: "07:00", days: [0, 1, 2, 3, 4, 5, 6] };
    expect(nextRun(daily, utc("2027-03-14T04:30Z"))).toBe(utc("2027-03-14T11:00Z"));
    expect(nextRun(daily, utc("2027-11-07T03:30Z"))).toBe(utc("2027-11-07T12:00Z"));
  });
});

test("an interval counts from its start, so late runs don't push later ones", () => {
  const every = { kind: "every" as const, minutes: 60 };
  const from = local(2026, 12, 26, 10, 7);
  let at = from;
  for (let i = 1; i <= 100; i++) {
    at = nextRun(every, at + 29_000 + restAfterRun(every), from)!;
    expect(at).toBe(from + i * HOUR);
  }
  expect(nextRun(every, from + 6 * HOUR + 1, from)).toBe(from + 7 * HOUR);
  expect(nextRun(every, from + 6.9 * HOUR + restAfterRun(every), from)).toBe(from + 8 * HOUR);
});

test("an interval stops at its end", () => {
  const every = { kind: "every" as const, minutes: 60, until: "2026-12-26T12:00" };
  const from = local(2026, 12, 26, 10, 0);
  expect(nextRun(every, local(2026, 12, 26, 11, 30), from)).toBe(local(2026, 12, 26, 12, 0));
  expect(nextRun(every, local(2026, 12, 26, 12, 0), from)).toBeNull();
});

test("a time in the past and an end before the first run are refused", () => {
  const now = local(2026, 12, 26, 12, 0);
  const past = "That time has passed. Pick a later one.";
  const short = "It would end before it runs. Pick a later end.";
  expect(scheduleProblem({ kind: "once", at: "2026-12-26T12:00" }, now)).toBe(past);
  expect(scheduleProblem({ kind: "once", at: "2026-12-26T12:01" }, now)).toBeNull();
  expect(scheduleProblem({ kind: "every", minutes: 60 }, now)).toBeNull();
  expect(scheduleProblem({ kind: "every", minutes: 60, until: "2026-12-26T12:30" }, now)).toBe(short);
  expect(
    scheduleProblem({ kind: "every", minutes: 60, until: "2026-12-26T12:30" }, now, { kind: "every", minutes: 60 }),
  ).toBeNull();
  expect(
    scheduleProblem({ kind: "every", minutes: 60, until: "2026-12-26T11:00" }, now, { kind: "every", minutes: 60 }),
  ).toBe(short);
});

test("a schedule can't run more often than every 15 minutes, and its days must exist", () => {
  const ok = (schedule: unknown) => Schedule.safeParse(schedule).success;
  expect(ok({ kind: "every", minutes: 15 })).toBe(true);
  expect(ok({ kind: "every", minutes: 14 })).toBe(false);
  expect(ok({ kind: "every", minutes: 720 })).toBe(true);
  expect(ok({ kind: "every", minutes: 721 })).toBe(false);
  expect(ok({ kind: "once", at: "2028-02-29T09:00" })).toBe(true);
  expect(ok({ kind: "once", at: "2027-02-29T09:00" })).toBe(false);
  expect(ok({ kind: "once", at: "2027-01-14T15:00Z" })).toBe(false);
});

test("one-time and repeating schedules read as plain words", () => {
  expect(describeTrigger({ kind: "once", at: "2027-01-14T15:00" })).toBe("Once, on Jan 14, 2027 at 3:00 PM");
  expect(describeTrigger({ kind: "every", minutes: 15 })).toBe("Every 15 minutes");
  expect(describeTrigger({ kind: "every", minutes: 60 })).toBe("Every hour");
  expect(describeTrigger({ kind: "every", minutes: 90 })).toBe("Every 90 minutes");
  expect(describeTrigger({ kind: "every", minutes: 120, until: "2027-01-15T18:30" })).toBe(
    "Every 2 hours, until Jan 15, 2027 at 6:30 PM",
  );
});
