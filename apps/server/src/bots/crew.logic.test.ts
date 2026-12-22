import { expect, test } from "bun:test";
import type { HarnessName, Subscription } from "@chitti/core/protocol";
import type { Limits } from "../harness/harness.ts";
import { type Access, BLOCKED_RETRY_MS, selectCoder, selectCrew, selectHelper } from "./crew.logic.ts";
import type { WorkerKind } from "./workers.logic.ts";

const now = 1_000_000_000;
const login = (harness: HarnessName, id: string = harness): Subscription => ({ id, harness, name: id, folder: null });
const installed = [login("claude"), login("codex")];
const second = login("claude", "claude-2");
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
  limits?: Record<string, Limits>;
  cooldown?: Record<string, number>;
  signedOut?: string[];
  installed?: Subscription[];
  at?: number;
  expected: { manager: string | null; workers: WorkerKind[]; retryAt: number | null };
}[] = [
  { name: "both available", expected: { manager: "claude", workers: ["sol", "opus"], retryAt: null } },
  {
    name: "only Codex available",
    limits: { claude: full("claude", claudeReset) },
    expected: { manager: "codex", workers: ["sol"], retryAt: null },
  },
  {
    name: "only Claude available",
    limits: { codex: full("codex", codexReset) },
    expected: { manager: "claude", workers: ["opus"], retryAt: null },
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
    expected: { manager: "codex", workers: ["sol"], retryAt: null },
  },
  {
    name: "cooldown also applies to workers",
    cooldown: { claude: claudeReset, codex: codexReset },
    at: codexReset,
    expected: { manager: "codex", workers: ["sol"], retryAt: null },
  },
  {
    name: "a shorter cooldown cannot bypass a known reset",
    limits: { claude: full("claude", claudeReset) },
    cooldown: { claude: codexReset },
    installed: [login("claude")],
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
    expected: { manager: "claude", workers: ["sol", "opus"], retryAt: null },
  },
  {
    name: "Claude is the only harness installed",
    installed: [login("claude")],
    expected: { manager: "claude", workers: ["opus"], retryAt: null },
  },
  {
    name: "Codex is the only harness installed",
    installed: [login("codex")],
    expected: { manager: "codex", workers: ["sol"], retryAt: null },
  },
  {
    name: "one login's limit leaves the other login of the same kind in use",
    installed: [login("claude"), second, login("codex")],
    limits: { claude: full("claude", claudeReset) },
    expected: { manager: "claude-2", workers: ["sol", "opus"], retryAt: null },
  },
  {
    name: "the first login takes over again once its limit ends",
    installed: [login("claude"), second],
    limits: { claude: full("claude", claudeReset) },
    at: claudeReset,
    expected: { manager: "claude", workers: ["opus"], retryAt: null },
  },
  {
    name: "his order decides between two ready logins",
    installed: [second, login("claude")],
    expected: { manager: "claude-2", workers: ["opus"], retryAt: null },
  },
  {
    name: "a signed-out login is skipped and never counts as coming back",
    installed: [login("claude"), second],
    signedOut: ["claude"],
    limits: { "claude-2": full("claude", claudeReset) },
    expected: { manager: null, workers: [], retryAt: claudeReset },
  },
  {
    name: "every login signed out has no return time",
    signedOut: ["claude", "codex"],
    expected: { manager: null, workers: [], retryAt: null },
  },
  { name: "no harness installed", installed: [], expected: { manager: null, workers: [], retryAt: null } },
];

const accessTo = (
  limits: Record<string, Limits> = {},
  cooldown: Record<string, number> = {},
  signedOut: string[] = [],
): Record<string, Access> =>
  Object.fromEntries(
    ["claude", "claude-2", "codex"].map((id) => [
      id,
      { limits: limits[id] ?? null, downUntil: cooldown[id] ?? 0, signedIn: signedOut.includes(id) ? false : null },
    ]),
  );

test.each(cases)("$name", ({ limits, cooldown, signedOut, installed: logins = installed, at = now, expected }) => {
  const { manager, workers, retryAt } = selectCrew(logins, accessTo(limits, cooldown, signedOut), at);
  expect({ manager: manager?.id ?? null, workers: [...workers], retryAt }).toEqual(expected);
});

const used = (harness: HarnessName, resetsAt: number): Limits => ({ ...full(harness, resetsAt), blocked: false });

test("a helper runs on Sol, moves when that plan is nearly used up, and follows his choice", () => {
  const both = ["sol", "opus"] as const;
  expect(selectHelper(both, {}, now)).toBe("sol");
  expect(selectHelper(both, { codex: used("codex", codexReset) }, now)).toBe("opus");
  expect(selectHelper(both, { codex: used("codex", codexReset) }, codexReset)).toBe("sol");
  expect(selectHelper(both, { codex: used("codex", codexReset), claude: used("claude", claudeReset) }, now)).toBe(
    "sol",
  );
  expect(selectHelper(["opus"], {}, now)).toBe("opus");
  expect(selectHelper([], {}, now)).toBeNull();
  expect(selectHelper(both, {}, now, "opus")).toBe("opus");
  expect(selectHelper(both, { claude: used("claude", claudeReset) }, now, "opus")).toBe("sol");
  expect(selectHelper(both, {}, now, "astra")).toBe("astra");
  expect(selectHelper(["opus"], {}, now, "astra")).toBe("opus");
});

test("coding threads run on Opus, with Astra when that plan is nearly used up, out or his choice", () => {
  const both = ["sol", "opus"] as const;
  expect(selectCoder(both, {}, now)).toBe("opus");
  expect(selectCoder(both, { claude: used("claude", claudeReset) }, now)).toBe("astra");
  expect(selectCoder(both, { claude: used("claude", claudeReset) }, claudeReset)).toBe("opus");
  expect(selectCoder(["sol"], {}, now)).toBe("astra");
  expect(selectCoder(both, {}, now, "astra")).toBe("astra");
  expect(selectCoder([], {}, now)).toBeNull();
});

test("Astra-first only changes manager preference while both subscriptions are ready", () => {
  const crew = selectCrew(installed, {}, now, "astra");
  expect(crew).toMatchObject({ manager: { id: "codex" }, workers: ["sol", "opus"], retryAt: null });
  expect(selectHelper(crew.workers, {}, now)).toBe("sol");
  expect(selectCrew(installed, accessTo({ codex: full("codex", codexReset) }), now, "astra").manager?.id).toBe(
    "claude",
  );
});
