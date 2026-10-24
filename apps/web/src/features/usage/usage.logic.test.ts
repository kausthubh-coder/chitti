import { expect, test } from "bun:test";
import { compactTokens, heatLevels, range } from "./usage.logic.ts";

test("usage numbers read the way the lab writes them", () => {
  expect(compactTokens(5_200_000)).toBe("5.2M");
  expect(compactTokens(18_400)).toBe("18K");
  expect(range(23.6, 29.2)).toBe("24–29%");
  expect(range(12, 12.2)).toBe("12%");
  expect(heatLevels([0, 50, 100])).toEqual([0, 50, 85]);
});
