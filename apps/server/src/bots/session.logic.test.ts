import { expect, test } from "bun:test";
import type { Limits } from "../harness/harness.ts";
import {
  atLimit,
  BLOCKED_RETRY_MS,
  limitEndsAt,
  lostSession,
  pickManager,
  sessionReason,
  workerReady,
} from "./session.logic.ts";

const now = 1_000_000_000;
const both = ["codex", "claude"] as const;
const full = (harness: "codex" | "claude", resetsAt: number | null): Limits => ({
  harness,
  windows: [{ id: "five_hour", label: "5-hour", usedPercent: 100, resetsAt }],
  blocked: true,
  at: now - 60_000,
});

test("Opus manages unless Claude is at its limit and Sol isn't", () => {
  expect(pickManager({}, both, now)).toBe("claude");
  expect(pickManager({ claude: full("claude", now + 3_600_000) }, both, now)).toBe("codex");
  expect(pickManager({ claude: full("claude", now + 3_600_000), codex: full("codex", now + 60_000) }, both, now)).toBe(
    "claude",
  );
  expect(pickManager({ claude: full("claude", now - 1) }, both, now)).toBe("claude");
  expect(pickManager({}, ["codex"], now)).toBe("codex");
});

test("a 90% window is not a limit; a full one counts until it resets", () => {
  const busy: Limits = {
    harness: "claude",
    windows: [{ id: "five_hour", label: "5-hour", usedPercent: 95, resetsAt: now + 60_000 }],
    blocked: false,
    at: now,
  };
  expect(atLimit(busy, now)).toBe(false);
  expect(atLimit(full("claude", now + 60_000), now)).toBe(true);
  expect(limitEndsAt(full("claude", now + 60_000), now)).toBe(now + 60_000);
  expect(limitEndsAt(busy, now)).toBeNull();
});

test("a limit seen only as an error is retried after 15 minutes", () => {
  const seen: Limits = { harness: "codex", windows: [], blocked: true, at: now };
  expect(atLimit(seen, now + BLOCKED_RETRY_MS - 1)).toBe(true);
  expect(atLimit(seen, now + BLOCKED_RETRY_MS)).toBe(false);
  expect(workerReady({ codex: seen }, both, now + 1)).toBe(false);
  expect(workerReady({}, both, now)).toBe(true);
  expect(workerReady({}, ["claude"], now)).toBe(false);
});

test("a new session is 'first' only when the bot never had one on that harness", () => {
  expect(sessionReason(undefined)).toBe("first");
  expect(sessionReason({ session: "s", startedAt: 0, lastTurnAt: 0, usedTokens: 0, windowTokens: null })).toBe("lost");
});

test("only a missing conversation counts as a lost session", () => {
  expect(lostSession("No conversation found with session ID: 1234")).toBe(true);
  expect(lostSession("API Error: 529 overloaded")).toBe(false);
  expect(lostSession(null)).toBe(false);
});
