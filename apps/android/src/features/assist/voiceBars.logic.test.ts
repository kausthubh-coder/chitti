import { expect, test } from "bun:test";
import { BAR_PEAK, BAR_REST, barHeight, followLevel, TALKING_HOLD_MS, talkingUntil } from "./voiceBars.logic.ts";

function run(levels: number[], frames: number, bar = 2, from = 0) {
  let envelope = from;
  const seen: number[] = [];
  for (let i = 0; i < frames; i++) {
    envelope = followLevel(envelope, levels[Math.floor(i / 2) % levels.length]!, 1000 / 60, bar);
    seen.push(envelope);
  }
  return seen;
}

test("silence keeps every bar at its calm resting height", () => {
  expect(run([0], 120).at(-1)).toBe(0);
  expect(BAR_REST.map((_, bar) => barHeight(bar, 0))).toEqual([...BAR_REST]);
});

test("a word lifts the bars within a few frames and they settle once it stops", () => {
  const rising = run([0.8], 6);
  expect(rising[0]).toBeGreaterThan(0.3);
  expect(rising.at(-1)).toBeGreaterThan(0.75);
  const falling = run([0], 60, 2, 0.8);
  expect(falling[5]).toBeGreaterThan(0.4);
  expect(falling.at(-1)).toBeLessThan(0.02);
});

test("levels arriving at 30 Hz come out as smooth 60 fps steps that move every frame and never jump", () => {
  const seen = run([0.2, 0.6, 0.3, 0.9, 0.1, 0.5], 120);
  const steps = seen.slice(1).map((v, i) => Math.abs(v - seen[i]!));
  expect(Math.max(...steps)).toBeLessThan(0.45);
  expect(Math.min(...steps)).toBeGreaterThan(0);
});

test("outer bars trail the middle so the row ripples instead of moving as one block", () => {
  const middle = run([1], 3, 2).at(-1)!;
  const edge = run([1], 3, 4).at(-1)!;
  expect(middle).toBeGreaterThan(edge);
});

test("a loud voice fills each bar to its peak and never past it", () => {
  expect(BAR_PEAK.map((_, bar) => barHeight(bar, 1.4))).toEqual([...BAR_PEAK]);
  expect(barHeight(2, 0.5)).toBe(14);
});

test("the bot counts as talking while its audio is loud, through short gaps between words, and stops soon after it goes quiet", () => {
  let until = 0;
  const talking = (now: number) => now < until;
  until = talkingUntil(until, 0.6, 1000);
  expect(talking(1000)).toBe(true);
  until = talkingUntil(until, 0.02, 1300);
  expect(talking(1300)).toBe(true);
  until = talkingUntil(until, 0.5, 1500);
  until = talkingUntil(until, 0.01, 1800);
  expect(talking(1500 + TALKING_HOLD_MS - 1)).toBe(true);
  expect(talking(1500 + TALKING_HOLD_MS)).toBe(false);
});
