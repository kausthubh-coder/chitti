import { expect, test } from "bun:test";
import { freeWorker, pageOf, pagesIn, workerKind, workerLabel, workerTag } from "./workers.logic.ts";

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

test("a new job goes to the first free helper of its kind, with no limit on how many run", () => {
  expect(freeWorker("sol", [])).toBe("sol");
  expect(freeWorker("sol", ["sol"])).toBe("sol-2");
  expect(freeWorker("sol", ["sol", "sol-3"])).toBe("sol-2");
  expect(freeWorker("opus", ["sol", "sol-2"])).toBe("opus");
  expect(freeWorker("sol", ["sol"], null, new Set(["sol-2"]))).toBe("sol-3");
  expect(freeWorker("sol", ["sol"], "sol-7")).toBe("sol-7");
  const running = Array.from({ length: 999 }, (_, i) => (i ? `astra-${i + 1}` : "astra"));
  expect(freeWorker("astra", running)).toBe("astra-1000");
  expect(workerKind("astra-1000")).toBe("astra");
});

test("a page is its address without the scheme, anchor or last slash, and a bare site is not a page", () => {
  expect(pageOf("https://jobs.example.test/apply/42/#top")).toBe("jobs.example.test/apply/42");
  expect(pageOf("http://jobs.example.test/apply/42")).toBe("jobs.example.test/apply/42");
  expect(pageOf("https://jobs.example.test/apply?id=1")).toBe("jobs.example.test/apply?id=1");
  expect(pageOf("https://jobs.example.test/")).toBeNull();
  expect(pageOf("com.apple.Notes")).toBeNull();
});

test("a brief names the pages whose full address is in it, once each", () => {
  expect(
    pagesIn(
      "Fill in https://jobs.example.test/apply/42, then check (https://jobs.example.test/apply/42) and https://news.example.test.",
    ),
  ).toEqual(["jobs.example.test/apply/42"]);
  expect(pagesIn("Compare laptop stands")).toEqual([]);
});
