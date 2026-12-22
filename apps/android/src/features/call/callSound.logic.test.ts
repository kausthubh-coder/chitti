import { expect, test } from "bun:test";
import { BARS, barAge, barHeight, NO_SOUND, nextSound } from "./callSound.logic.ts";

test("the newest sound comes first and old sound falls off the end", () => {
  let sound = nextSound(NO_SOUND, { bot: 0.5, you: 0 });
  expect(sound.bot[0]).toBe(0.5);
  expect(sound.bot).toHaveLength(BARS);
  for (let i = 0; i < BARS; i++) sound = nextSound(sound, { bot: 0, you: 0 });
  expect(sound).toEqual(NO_SOUND);
});

test("silence after silence changes nothing, so the bars stop redrawing", () => {
  expect(nextSound(NO_SOUND, { bot: 0, you: 0 })).toBe(NO_SOUND);
});

test("sound starts in the middle and moves out to both sides alike", () => {
  expect([0, 10, 11, 12, 13, 23].map(barAge)).toEqual([11, 1, 0, 0, 1, 11]);
});

test("a quiet bar is a dot and the middle bars are the tallest", () => {
  expect(barHeight(0, 0)).toBe(3);
  expect(barHeight(11, 1)).toBeCloseTo(29.97, 1);
  expect(barHeight(12, 1)).toBeCloseTo(barHeight(11, 1));
  expect(barHeight(0, 1)).toBeLessThan(barHeight(11, 1));
});
