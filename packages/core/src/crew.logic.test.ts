import { expect, test } from "bun:test";
import { crewLine } from "./crew.logic.ts";
import type { WorkState } from "./protocol.ts";

const turn = (harness: "codex" | "claude") => ({ id: "t", harness, startedAt: 1 });
const work: WorkState = { id: "w", task: "Open example.com", worker: "sol", harness: "codex", startedAt: 2 };
const draft: WorkState = { id: "w2", task: "Draft the email", worker: "opus", harness: "claude", startedAt: 3 };

test("the details line says who is running right now", () => {
  expect(crewLine({ turn: null, harness: null })).toBe("Hasn't worked yet");
  expect(crewLine({ turn: turn("claude"), harness: "claude", works: [] })).toBe("Opus is on it");
  expect(crewLine({ turn: turn("claude"), harness: "claude", works: [work] })).toBe("Opus is managing, Sol is working");
  expect(crewLine({ turn: turn("claude"), harness: "claude", works: [draft] })).toBe(
    "Opus is managing, an Opus worker is on it",
  );
  expect(crewLine({ turn: turn("claude"), harness: "claude", works: [work, draft] })).toBe(
    "Opus is managing, 2 workers are on it",
  );
  expect(crewLine({ turn: turn("codex"), harness: "codex", works: [] })).toBe(
    "Sol is on it while Opus is at its limit",
  );
  expect(crewLine({ turn: null, harness: "claude", works: [] })).toBe("Opus manages, Sol does the heavy lifting");
});
