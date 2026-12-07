import { expect, test } from "bun:test";
import { usageWindowPace } from "@chitti/core/usage.logic";
import { attribute, currentWindow } from "./attribution.logic.ts";

const MIN = 60_000;
const s = (minute: number, usedPercent: number, resetsAt = 999) => ({ at: minute * MIN, usedPercent, resetsAt });

test("a rise while only his bots ran is his, while nothing of his ran is his friend's, and a partial overlap is can't tell", () => {
  const samples = [s(0, 10), s(10, 14), s(20, 17), s(30, 19)];
  const activity = [
    { who: "school", start: 0, end: 10 * MIN },
    { who: "t3", start: 25 * MIN, end: 28 * MIN },
  ];
  const share = attribute(samples, activity);
  expect(share.mine).toBe(4);
  expect(share.friend).toBe(3);
  expect(share.unknown).toBe(2);
  expect(share.byWho).toEqual({ school: 4 });
});

test("his share of a rise is split between the bots and T3 by how long each ran", () => {
  const share = attribute(
    [s(0, 0), s(10, 6)],
    [
      { who: "school", start: 0, end: 10 * MIN },
      { who: "t3", start: 5 * MIN, end: 10 * MIN },
    ],
  );
  expect(share.byWho.school).toBeCloseTo(4);
  expect(share.byWho.t3).toBeCloseTo(2);
});

test("only samples from the current window count, and pace is the share of the window gone by", () => {
  expect(currentWindow([s(0, 80, 1), s(5, 2, 2), s(9, 4, 2)]).map((x) => x.usedPercent)).toEqual([2, 4]);
  expect(usageWindowPace(10_080 * MIN, "weekly", 2_520 * MIN)).toBeCloseTo(0.25);
});

test("a rise counts from the last time the old value was seen, not from when it first appeared", () => {
  const samples = [
    { at: 0, lastSeen: 20 * MIN, usedPercent: 18, resetsAt: 1 },
    { at: 40 * MIN, lastSeen: 40 * MIN, usedPercent: 21, resetsAt: 1 },
  ];
  expect(attribute(samples, [{ who: "research", start: 20 * MIN, end: 40 * MIN }]).byWho).toEqual({ research: 3 });
});
