import { expect, test } from "bun:test";
import { liquidMap, PLAIN_RIM_DARK, PLAIN_RIM_LIGHT, plainRim } from "./liquid.logic";

const at = (map: ReturnType<typeof liquidMap>, x: number, y: number) => {
  const i = (y * map.width + x) * 4;
  return [map.pixels[i], map.pixels[i + 1]];
};

test("the middle of a glass pill does not bend what is behind it", () => {
  const map = liquidMap(200, 52, 26, 12);
  expect(at(map, 100, 26)).toEqual([128, 128]);
  expect(at(map, 60, 26)).toEqual([128, 128]);
});

test("the rim pulls what is behind it toward the middle", () => {
  const map = liquidMap(200, 52, 26, 12);
  const [left] = at(map, 26, 0);
  const [, top] = at(map, 100, 0);
  const [, bottom] = at(map, 100, 51);
  const [right] = at(map, 199, 26);
  expect(top).toBeGreaterThan(240);
  expect(bottom).toBeLessThan(16);
  expect(right).toBeLessThan(16);
  expect(left).toBe(128);
  expect(at(map, 0, 26)[0]).toBeGreaterThan(240);
});

test("the bend fades out across the bezel", () => {
  const map = liquidMap(200, 52, 26, 12);
  const top = [0, 3, 6, 9, 12].map((y) => at(map, 100, y)[1]!);
  expect(top).toEqual([...top].sort((a, b) => b - a));
  expect(top.at(-1)).toBe(128);
});

const rgba = (map: ReturnType<typeof plainRim>, x: number, y: number) => {
  const i = (y * map.width + x) * 4;
  return [...map.pixels.slice(i, i + 4)];
};

test("a bubble rim leaves the middle of the glass clear", () => {
  const rim = plainRim(200, 44, 22, 1, PLAIN_RIM_LIGHT);
  expect(rgba(rim, 100, 22)).toEqual([0, 0, 0, 0]);
  expect(rgba(rim, 30, 22)).toEqual([0, 0, 0, 0]);
});

test("a bubble rim glints white at 10 and 4 o'clock and stays dim at 2 o'clock", () => {
  const rim = plainRim(44, 44, 22, 2, PLAIN_RIM_LIGHT);
  const glint = (deg: number) => {
    const a = (deg * Math.PI) / 180;
    const x = Math.round(44 + Math.cos(a) * (44 - 8));
    const y = Math.round(44 + Math.sin(a) * (44 - 8));
    return rgba(rim, x, y);
  };
  const tenOClock = glint(-135);
  const fourOClock = glint(45);
  const twoOClock = glint(-45);
  expect(tenOClock[3]).toBeGreaterThan(200);
  expect(Math.min(...tenOClock.slice(0, 3))).toBeGreaterThan(240);
  expect(fourOClock[3]).toBeGreaterThan(160);
  expect(twoOClock[3]).toBeLessThan(fourOClock[3]! / 2);
});

test("the rainbow film shows away from the light", () => {
  const rim = plainRim(200, 44, 22, 2, PLAIN_RIM_LIGHT);
  const ring = [0, 1, 2, 3, 4, 5, 6, 7].map((y) => rgba(rim, 200, 87 - y));
  const tinted = ring.filter(([r, g, b, a]) => a! > 20 && Math.max(r!, g!, b!) - Math.min(r!, g!, b!) > 40);
  expect(tinted.length).toBeGreaterThan(0);
});

test("dark glass outlines its edge in white, light glass in black", () => {
  const light = plainRim(100, 40, 20, 1, { ...PLAIN_RIM_LIGHT, iridescence: 0, rimGlow: 0, spec: 0, glints: 0 });
  const dark = plainRim(100, 40, 20, 1, { ...PLAIN_RIM_DARK, iridescence: 0, rimGlow: 0, spec: 0, glints: 0 });
  expect(rgba(light, 50, 39).slice(0, 3)).toEqual([0, 0, 0]);
  expect(rgba(dark, 50, 39).slice(0, 3)).toEqual([255, 255, 255]);
  expect(rgba(dark, 50, 39)[3]).toBeGreaterThan(0);
});
