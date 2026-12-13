import { expect, test } from "bun:test";
import {
  followLevel,
  PILL_PEAK,
  PILL_REST,
  PILL_SIDE,
  pillHeight,
  pillLevel,
  pillSweep,
  TALKING_HOLD_MS,
  talkingUntil,
  WAVE_RADIUS,
} from "./voiceBars.logic.ts";

function run(levels: number[], frames: number, bar = 2, from = 0) {
  let envelope = from;
  const seen: number[] = [];
  for (let i = 0; i < frames; i++) {
    envelope = followLevel(envelope, levels[Math.floor(i / 2) % levels.length]!, 1000 / 60, bar);
    seen.push(envelope);
  }
  return seen;
}

const pills = Array.from({ length: 2 * PILL_SIDE + 1 }, (_, i) => i - PILL_SIDE);

test("silence keeps every pill at its calm resting height at any phase", () => {
  expect(run([0], 120).at(-1)).toBe(0);
  const quiet = Array<number>(WAVE_RADIUS + 1).fill(0);
  for (const phase of [0, 1.3, 9])
    expect(pills.map((p) => pillHeight(pillLevel(quiet, p, phase)))).toEqual(pills.map(() => PILL_REST));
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

test("a loud voice lifts the middle pill highest, the outer pills less, and none past the peak", () => {
  const loud = Array<number>(WAVE_RADIUS + 1).fill(1.4);
  const heights = pills.map((p) => pillHeight(pillLevel(loud, p, 0)));
  expect(Math.max(...heights)).toBeLessThanOrEqual(PILL_PEAK);
  expect(Math.max(...heights)).toBeGreaterThan(PILL_PEAK * 0.75);
  expect(heights[0]!).toBeLessThan(Math.max(...heights));
  expect(pillHeight(2)).toBe(PILL_PEAK);
});

test("the pills sway: the same voice gives a different row as the phase moves, so they never move as one block", () => {
  const voice = Array<number>(WAVE_RADIUS + 1).fill(0.7);
  const row = (phase: number) => pills.map((p) => pillLevel(voice, p, phase));
  expect(row(0)).not.toEqual(row(0.8));
  expect(new Set(row(0.8).map((v) => v.toFixed(3))).size).toBeGreaterThan(3);
});

test("while connecting, a swell walks across the pills from left to right", () => {
  const brightest = (sweep: number) =>
    pills.reduce((best, p) => (pillSweep(sweep, p) > pillSweep(sweep, best) ? p : best));
  expect(brightest(0.25)).toBeLessThan(0);
  expect(brightest(0.5)).toBe(0);
  expect(brightest(0.75)).toBeGreaterThan(0);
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
