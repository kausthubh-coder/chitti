import { expect, test } from "bun:test";
import { crewLine } from "./crew.logic.ts";

const turn = (harness: "codex" | "claude") => ({ id: "t", harness, startedAt: 1 });
const work = { id: "w", task: "Open example.com", startedAt: 2 };

test("the details line says who is running right now", () => {
  expect(crewLine({ turn: null, harness: null })).toBe("Hasn't worked yet");
  expect(crewLine({ turn: turn("claude"), harness: "claude", work: null })).toBe("Opus is on it");
  expect(crewLine({ turn: turn("claude"), harness: "claude", work })).toBe("Opus is managing, Sol is working");
  expect(crewLine({ turn: turn("codex"), harness: "codex", work: null })).toBe(
    "Sol is on it while Opus is at its limit",
  );
  expect(crewLine({ turn: null, harness: "claude", work: null })).toBe("Opus manages, Sol does the heavy lifting");
});
