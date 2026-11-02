import { describe, expect, test } from "bun:test";
import { argb, bendAt, fitOptics, knobOptics, LENS, mixHex, peakBend, segmentOptics, squash } from "./bubble.logic";

describe("bendAt", () => {
  test("the flat middle of the glass does not bend", () => {
    expect(bendAt(1, LENS)).toBe(0);
  });

  test("the outer edge bends by Snell's law through the bezel", () => {
    const incidence = Math.atan((16 / 12) * 3);
    const refracted = Math.asin(Math.sin(incidence) / 1.6);
    expect(bendAt(0, LENS)).toBeCloseTo(8 * Math.tan(incidence - refracted), 6);
  });
});

describe("fitOptics", () => {
  test("a 28dp knob never shifts pixels more than a sixth of its height", () => {
    const fit = fitOptics(28, 28, knobOptics(28));
    const peak = peakBend({ ...knobOptics(28), bezel: fit.bezel });
    expect(peak * fit.gain + fit.zoom * 14).toBeCloseTo(Math.max(2, 28 * 0.16), 6);
  });

  test("glass with room to spare keeps its full bend", () => {
    const fit = fitOptics(400, 200, { ...LENS, zoom: 0 });
    expect(fit.gain).toBe(1);
    expect(fit.zoom).toBe(0);
  });

  test("the bezel never passes the middle of a small shape", () => {
    expect(fitOptics(10, 8, LENS).bezel).toBe(4);
  });

  test("the colour split stays near 1px whatever the bend", () => {
    const flat = { ...LENS, zoom: 0 };
    expect(fitOptics(400, 200, flat).split * peakBend(flat)).toBeCloseTo(0.7 * 1.6, 6);
  });
});

describe("knobOptics", () => {
  test("a big knob gets a wide, strong rim", () => {
    expect(knobOptics(68)).toMatchObject({ bezel: 68 * 0.3, thickness: 68 * 0.55, maxShift: 0.3, zoom: 0.08 });
  });

  test("a small knob gets the lens scaled to its size", () => {
    expect(knobOptics(34)).toMatchObject({ bezel: 6, thickness: 8, maxShift: 0.16 });
  });
});

test("segmentOptics scales the lens to the segment height", () => {
  expect(segmentOptics(34)).toMatchObject({ bezel: 34 * 0.28, thickness: 34 * 0.4, maxShift: 0.12, zoom: 0.05 });
});

test("squash flattens short glass by 10%, and tall glass by 9dp", () => {
  const [wide, short] = squash(44);
  expect(wide).toBeCloseTo(1.06, 9);
  expect(short).toBeCloseTo(0.9, 9);
  expect(squash(200)).toEqual([1 + (9 / 200) * 0.6, 1 - 9 / 200]);
});

test("mixHex moves one hex colour toward another by the amount", () => {
  expect(mixHex("#000000", "#ffffff", 0)).toBe("#000000");
  expect(mixHex("#000000", "#ffffff", 1)).toBe("#ffffff");
  expect(mixHex("#ffffff", "#c05a9e", 0.5)).toBe("#e0adcf");
});

test("argb packs a hex colour and an alpha the way Android reads a colour int", () => {
  expect(argb("#ffffff", 1)).toBe(0xffffffff);
  expect(argb("#0a0b0c", 0.5)).toBe(0x800a0b0c);
  expect(argb("#000000", 0)).toBe(0);
});
