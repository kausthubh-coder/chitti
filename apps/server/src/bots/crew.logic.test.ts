import { expect, test } from "bun:test";
import type { HarnessName } from "@chitti/core/protocol";
import type { Limits } from "../harness/harness.ts";
import {
  BLOCKED_RETRY_MS,
  type LimitsByHarness,
  selectCrew,
  selectWorker,
  type UnavailableUntil,
} from "./crew.logic.ts";

const now = 1_000_000_000;
const installed = ["claude", "codex"] as const;
const claudeReset = now + 3_600_000;
const codexReset = now + 60_000;
const full = (harness: HarnessName, resetsAt: number | null): Limits => ({
  harness,
  windows: [{ id: "five_hour", label: "5-hour", usedPercent: 100, resetsAt }],
  blocked: true,
  at: now,
});

const cases: {
  name: string;
  limits?: LimitsByHarness;
  cooldown?: UnavailableUntil;
  installed?: readonly HarnessName[];
  at?: number;
  expected: ReturnType<typeof selectCrew>;
}[] = [
  { name: "both available", expected: { manager: "opus", workers: ["sol", "opus"], retryAt: null } },
  {
    name: "only Codex available",
    limits: { claude: full("claude", claudeReset) },
    expected: { manager: "astra", workers: ["sol"], retryAt: null },
  },
  {
    name: "only Claude available",
    limits: { codex: full("codex", codexReset) },
    expected: { manager: "opus", workers: ["opus"], retryAt: null },
  },
  {
    name: "both limited with known resets",
    limits: { claude: full("claude", claudeReset), codex: full("codex", codexReset) },
    expected: { manager: null, workers: [], retryAt: codexReset },
  },
  {
    name: "both limited when one reset is unknown",
    limits: { claude: full("claude", claudeReset), codex: full("codex", null) },
    expected: { manager: null, workers: [], retryAt: now + BLOCKED_RETRY_MS },
  },
  {
    name: "reset time from a rejection without a usage window",
    limits: {
      claude: { harness: "claude", blocked: true, windows: [], at: now, resetsAt: codexReset },
      codex: full("codex", null),
    },
    expected: { manager: null, workers: [], retryAt: codexReset },
  },
  {
    name: "the unknown limit expires at the fallback deadline",
    limits: { claude: full("claude", claudeReset), codex: full("codex", null) },
    at: now + BLOCKED_RETRY_MS,
    expected: { manager: "astra", workers: ["sol"], retryAt: null },
  },
  {
    name: "cooldown also applies to workers",
    cooldown: { claude: claudeReset, codex: codexReset },
    at: codexReset,
    expected: { manager: "astra", workers: ["sol"], retryAt: null },
  },
  {
    name: "a shorter cooldown cannot bypass a known reset",
    limits: { claude: full("claude", claudeReset) },
    cooldown: { claude: codexReset },
    installed: ["claude"],
    at: codexReset,
    expected: { manager: null, workers: [], retryAt: claudeReset },
  },
  {
    name: "a usage warning leaves both harnesses available",
    limits: {
      claude: {
        ...full("claude", claudeReset),
        blocked: false,
        windows: [{ id: "five_hour", label: "5-hour", usedPercent: 95, resetsAt: claudeReset }],
      },
    },
    expected: { manager: "opus", workers: ["sol", "opus"], retryAt: null },
  },
  {
    name: "Claude is the only harness installed",
    installed: ["claude"],
    expected: { manager: "opus", workers: ["opus"], retryAt: null },
  },
  {
    name: "Codex is the only harness installed",
    installed: ["codex"],
    expected: { manager: "astra", workers: ["sol"], retryAt: null },
  },
  { name: "no harness installed", installed: [], expected: { manager: null, workers: [], retryAt: null } },
];

test.each(cases)("$name", ({ limits = {}, cooldown = {}, installed: harnesses = installed, at = now, expected }) => {
  expect(selectCrew(limits, cooldown, harnesses, at)).toEqual(expected);
});

test("judgment stays off Sol, with live headroom and explicit preferences deciding between Opus and Astra", () => {
  const both = ["sol", "opus"] as const;
  const high = { ...full("claude", claudeReset), blocked: false };
  expect(selectWorker(both, undefined, "design", {}, now)).toBe("opus");
  expect(selectWorker(both, "sol", "design", {}, now)).toBe("opus");
  expect(selectWorker(both, undefined, "engineering", { claude: high }, now)).toBe("astra");
  expect(selectWorker(both, "opus", "judgment", { claude: high }, now)).toBe("opus");
  expect(selectWorker(both, undefined, "engineering", { claude: high }, claudeReset)).toBe("opus");
  expect(selectWorker(["sol"], "opus", "design", {}, now)).toBe("astra");
  expect(selectWorker(["sol"], undefined, "judgment", {}, now)).toBe("astra");
  expect(
    selectWorker(both, undefined, "execution", { codex: { ...full("codex", codexReset), blocked: false } }, now),
  ).toBe("opus");
  expect(selectWorker(both, undefined, "computer", {}, now)).toBe("sol");
  expect(selectWorker([], undefined, "engineering", {}, now)).toBeNull();
});

test("Astra-first only changes manager preference while both subscriptions are ready", () => {
  const crew = selectCrew({}, {}, installed, now, "astra");
  expect(crew).toEqual({ manager: "astra", workers: ["sol", "opus"], retryAt: null });
  expect(selectWorker(crew.workers, undefined, "computer", {}, now)).toBe("sol");
  expect(selectWorker(crew.workers, undefined, "execution", {}, now)).toBe("sol");
  expect(selectCrew({ codex: full("codex", codexReset) }, {}, installed, now, "astra").manager).toBe("opus");
});
