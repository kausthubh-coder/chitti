import { expect, test } from "bun:test";
import { BUBBLE_LENS, bubbleMap, bubbleRim, colorSplit, DARK_RIM, LIGHT_RIM } from "./bubble.logic";

const pixel = (img: { width: number; pixels: Uint8ClampedArray }, x: number, y: number) => {
  const i = (y * img.width + x) * 4;
  return [img.pixels[i]!, img.pixels[i + 1]!, img.pixels[i + 2]!, img.pixels[i + 3]!];
};

test("the middle of a bubble pill does not bend what is behind it", () => {
  const map = bubbleMap(200, 52, 26, BUBBLE_LENS);
  expect(pixel(map, 100, 26).slice(0, 2)).toEqual([128, 128]);
  expect(pixel(map, 60, 26).slice(0, 2)).toEqual([128, 128]);
});

test("the rim of a bubble pulls what is behind it toward the middle", () => {
  const map = bubbleMap(200, 52, 26, BUBBLE_LENS);
  expect(pixel(map, 100, 0)[1]).toBeGreaterThan(200);
  expect(pixel(map, 100, 51)[1]).toBeLessThan(56);
  expect(pixel(map, 0, 26)[0]).toBeGreaterThan(200);
  expect(pixel(map, 199, 26)[0]).toBeLessThan(56);
});

test("no bubble shifts pixels by more than a sixth of its short side", () => {
  const map = bubbleMap(44, 44, 22, BUBBLE_LENS);
  expect(map.shiftPx).toBeLessThanOrEqual(44 * BUBBLE_LENS.maxShift + 1e-6);
  expect(map.scale).toBeCloseTo(map.shiftPx * 2, 6);
});

test("the colour split stays about one pixel whatever the bend", () => {
  for (const shift of [2, 7, 20, 60]) expect(colorSplit(0.7, shift) * shift).toBeLessThanOrEqual(1.13);
});

test("the light bubble rim is clear in the middle and glints at ten and four o'clock", () => {
  const rim = bubbleRim(120, 120, 60, 1, LIGHT_RIM);
  expect(pixel(rim, 60, 60)[3]).toBe(0);
  const inset = 60 - 60 / Math.SQRT2 + 5;
  const tenOClock = pixel(rim, Math.round(inset), Math.round(inset));
  const fourOClock = pixel(rim, Math.round(120 - inset), Math.round(120 - inset));
  const twoOClock = pixel(rim, Math.round(120 - inset), Math.round(inset));
  expect(tenOClock[3]).toBeGreaterThan(twoOClock[3]!);
  expect(fourOClock[3]).toBeGreaterThan(twoOClock[3]!);
  expect(tenOClock.slice(0, 3).every((c) => c > 230)).toBe(true);
});

test("the rim carries a rainbow film, quieter in dark mode", () => {
  const light = pixel(bubbleRim(120, 52, 26, 1, LIGHT_RIM), 60, 49);
  const dark = pixel(bubbleRim(120, 52, 26, 1, DARK_RIM), 60, 49);
  expect(Math.max(...light.slice(0, 3)) - Math.min(...light.slice(0, 3))).toBeGreaterThan(60);
  expect(Math.max(...dark.slice(0, 3)) - Math.min(...dark.slice(0, 3))).toBeGreaterThan(60);
  expect(dark[3]).toBeLessThan(light[3]!);
});
