import { expect, test } from "bun:test";
import { liquidMap } from "./liquid.logic";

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
