import { expect, test } from "bun:test";
import { pickRegion } from "./pick.logic";

test("a point yields a bounded area near an edge or on a small source", () => {
  const frame = { width: 1000, height: 600 };
  expect(pickRegion({ x: 990, y: 8 }, { x: 990, y: 8 }, frame)).toEqual({ left: 680, top: 0, width: 320, height: 200 });
  expect(pickRegion({ x: 2, y: 0 }, { x: 2, y: 0 }, { width: 64, height: 40 })).toEqual({
    left: 0,
    top: 0,
    width: 64,
    height: 40,
  });
});

test("the visible crop matches a reversed drag and stays inside the selected frame", () => {
  const frame = { width: 1000, height: 600 };
  expect(pickRegion({ x: 880, y: 503.1 }, { x: 550.5, y: 202 }, frame)).toEqual({
    left: 550,
    top: 202,
    width: 330,
    height: 302,
  });
  expect(pickRegion({ x: 350, y: 300 }, { x: -4, y: 870 }, frame)).toEqual({
    left: 0,
    top: 300,
    width: 350,
    height: 300,
  });
  expect(pickRegion({ x: 1000, y: 0 }, { x: 1000, y: 550 }, frame)).toEqual({
    left: 999,
    top: 0,
    width: 1,
    height: 550,
  });
});
