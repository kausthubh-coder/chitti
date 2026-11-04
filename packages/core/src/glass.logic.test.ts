import { expect, test } from "bun:test";
import { savedBubbles } from "./glass.logic.ts";

test("Bubble stays on for a device that turned glass on before the redo renamed it", () => {
  expect(savedBubbles("bubble")).toBe(true);
  expect(savedBubbles("critly")).toBe(true);
  expect(savedBubbles("plain")).toBe(true);
});

test("Solid stays the default and the off switch stays off", () => {
  expect(savedBubbles(null)).toBe(false);
  expect(savedBubbles("off")).toBe(false);
  expect(savedBubbles("")).toBe(false);
});
