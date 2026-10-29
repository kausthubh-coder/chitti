import { nameOf } from "@chitti/core/bots.logic";
import type { AppState, HarnessName, SessionState } from "@chitti/core/protocol";
import { callsSince } from "../calls/calls.logic.ts";
import type { Limits } from "../harness/harness.ts";
import { memoryNote } from "../memory/memory.logic.ts";
import { instructionsNote } from "./instructions.logic.ts";

export const BLOCKED_RETRY_MS = 15 * 60_000;

export const IDLE_COMPACT_MS = 55 * 60_000;

export const IDLE_COMPACT_MIN_TOKENS = 50_000;

export type LimitsByHarness = Partial<Record<HarnessName, Limits | null>>;

function fullWindowsReset(limits: Limits): number | null {
  const resets = limits.windows.flatMap((w) => (w.usedPercent >= 100 && w.resetsAt !== null ? [w.resetsAt] : []));
  return resets.length ? Math.max(...resets) : null;
}

export function atLimit(limits: Limits | null | undefined, now: number): boolean {
  if (!limits?.blocked) return false;
  const reset = fullWindowsReset(limits);
  return reset !== null ? reset > now : now - limits.at < BLOCKED_RETRY_MS;
}

export function limitEndsAt(limits: Limits | null | undefined, now: number): number | null {
  return limits && atLimit(limits, now) ? fullWindowsReset(limits) : null;
}

export function pickManager(limits: LimitsByHarness, available: readonly HarnessName[], now: number): HarnessName {
  if (!available.includes("claude")) return "codex";
  if (atLimit(limits.claude, now) && available.includes("codex") && !atLimit(limits.codex, now)) return "codex";
  return "claude";
}

export function workerReady(limits: LimitsByHarness, available: readonly HarnessName[], now: number): boolean {
  return available.includes("codex") && !atLimit(limits.codex, now);
}

export function sessionReason(previous: SessionState | undefined): "first" | "lost" {
  return previous ? "lost" : "first";
}

const LOST_SESSION = /no conversation found|session .*not found|no rollout found|thread not found/i;

export function lostSession(error: string | null): boolean {
  return Boolean(error && LOST_SESSION.test(error));
}

export const LIMIT_ERROR = /usage limit|rate limit|quota|429|too many requests|credits/i;

export type Seen = { seq: number; at: number; instructions: string; name: string };

export function seenNow(state: AppState, botId: string, now = Date.now()): Seen {
  return {
    seq: state.seq,
    at: now,
    instructions: state.bots[botId]?.bot.instructions ?? "",
    name: nameOf(state, botId),
  };
}

export function catchUp(state: AppState, botId: string, before: Seen | undefined, now = Date.now()): string {
  const { instructions, name } = seenNow(state, botId, now);
  const changed = before !== undefined && before.instructions !== instructions;
  const renamed = before !== undefined && before.name !== name;
  return (
    memoryNote(state, botId, before?.seq ?? 0, before?.at ?? now, now) +
    (renamed ? `\n\nKausthubh renamed you to "${name}". Go by that name from now on.` : "") +
    (changed ? instructionsNote(instructions) : "") +
    callsSince(state, botId, before?.seq ?? 0)
  );
}
