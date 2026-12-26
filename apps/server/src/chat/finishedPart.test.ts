import { expect, test } from "bun:test";
import { finishedPart } from "./chat.logic.ts";

test("a reply waits for a table row that has no leading pipe", () => {
  expect(finishedPart("Look.\n\nFlight | Note\n--- | ---\nUnited. Cheapest | $300")).toBe("Look.\n\n");
});

test("a reply waits for a table row whose first cell is still being written", () => {
  expect(finishedPart("Look.\n\nFlight | Note\n--- | ---\nUnited. Cheapest")).toBe("Look.\n\n");
});

test("a reply waits for a bullet or a fenced code block to finish", () => {
  expect(finishedPart("Look.\n\n• United. Cheapest")).toBe("Look.\n\n");
  expect(finishedPart("Look.\n\n```text\nFirst line.\n\nMore")).toBe("Look.\n\n");
});
