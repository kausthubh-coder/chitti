import { describe, expect, test } from "bun:test";
import { bevelFor, liveness, modeBasis, oilLarge, resizeKick, soapMaterial, toward, wobbleFor } from "./soap.logic";

describe("soapMaterial", () => {
  test("a bubble is calm at rest and blooms when touched", () => {
    expect(soapMaterial("control", false).iridescence).toBe(0.1);
    expect(soapMaterial("control", false).liveIridescence).toBe(0.45);
    expect(soapMaterial("control", true).iridescence).toBe(0.5);
    expect(soapMaterial("control", true).liveIridescence).toBe(2);
  });
  test("a solid control takes no tint", () => {
    expect(soapMaterial("solid", true).tinted).toBe(false);
  });
  test("a wide field stays quieter than a small control", () => {
    expect(soapMaterial("wide", true).liveIridescence).toBeLessThan(soapMaterial("control", true).liveIridescence);
    expect(soapMaterial("wide", false).iridescence).toBeLessThan(soapMaterial("control", false).iridescence);
  });
});

describe("wobbleFor", () => {
  test("small controls wobble more than the catalog's big ones, up to a limit", () => {
    expect(wobbleFor("control", 22, 1)).toBeCloseTo(0.69, 2);
    expect(wobbleFor("control", 5, 1)).toBe(1.3);
  });
  test("the setting scales it and zero stops it", () => {
    expect(wobbleFor("control", 22, 0.5)).toBeCloseTo(0.345, 2);
    expect(wobbleFor("wide", 22, 0)).toBe(0);
  });
});

describe("liveness", () => {
  test("at rest there is no colour, and a press is full colour", () => {
    expect(liveness(0, 0, 0, 0, 0, 22, false)).toBe(0);
    expect(liveness(0, 0, 0, 0, 0, 22, true)).toBe(1);
  });
  test("a swing too small to see stays calm, and a big one blooms fully", () => {
    expect(liveness(0.005, 0, 0, 0, 0, 22, false)).toBe(0);
    expect(liveness(0.2, 0, 0, 0, 0, 22, false)).toBe(1);
  });
  test("toward mixes rest and live", () => {
    expect(toward(0.1, 0.5, 0)).toBe(0.1);
    expect(toward(0.1, 0.5, 1)).toBe(0.5);
  });
});

test("the bevel follows the control and has a floor", () => {
  expect(bevelFor(10)).toBeCloseTo(6.2, 2);
  expect(bevelFor(2)).toBe(3);
  expect(bevelFor(100)).toBe(8);
});

test("the oil only gathers at the rim on long shapes", () => {
  expect(oilLarge(44, 44)).toBe(0);
  expect(oilLarge(224, 44)).toBe(1);
});

test("a wobble's outline is limited so a shape never tears", () => {
  const [a, b, c, d] = modeBasis(1, 0, 0, 1);
  expect(a).toBeCloseTo(0.12);
  expect(b).toBe(0);
  expect(c).toBe(0);
  expect(d).toBeCloseTo(0.08);
  expect(modeBasis(0, 0, 0, 0)).toEqual([0, 0, 0, 0]);
});

test("a shape that changes size kicks in proportion, not when appearing", () => {
  expect(resizeKick(0, 100)).toBe(0);
  expect(resizeKick(100, 101)).toBe(0);
  expect(resizeKick(100, 120)).toBeCloseTo(0.3);
  expect(resizeKick(100, 300)).toBe(0.6);
});
