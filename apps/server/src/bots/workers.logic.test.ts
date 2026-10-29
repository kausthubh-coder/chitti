import { expect, test } from "bun:test";
import { freeWorker, workerKind, workerLabel, workerTag } from "./workers.logic.ts";

test("workers are named by kind and number, and read as coworkers to the manager", () => {
  expect(workerKind("sol")).toBe("sol");
  expect(workerKind("sol-2")).toBe("sol");
  expect(workerKind("opus")).toBe("opus");
  expect(workerKind("opus-3")).toBe("opus");
  expect(workerKind("sol-1")).toBeNull();
  expect(workerKind("gpt")).toBeNull();
  expect(workerLabel("sol")).toBe("Sol");
  expect(workerLabel("sol-2")).toBe("Sol 2");
  expect(workerLabel("opus")).toBe("Opus worker");
  expect(workerTag("opus-2")).toBe("[Opus worker 2]");
  expect(workerTag("sol")).toBe("[Sol]");
});

test("a new task goes to the first free worker of its kind, up to three running at once", () => {
  expect(freeWorker("sol", [])).toBe("sol");
  expect(freeWorker("sol", ["sol"])).toBe("sol-2");
  expect(freeWorker("sol", ["sol", "sol-3"])).toBe("sol-2");
  expect(freeWorker("opus", ["sol", "sol-2"])).toBe("opus");
  expect(freeWorker("opus", ["sol", "sol-2", "opus"])).toBeNull();
  expect(freeWorker("sol", ["sol", "sol-2", "sol-3"])).toBeNull();
});
