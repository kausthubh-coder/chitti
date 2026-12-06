import type { HarnessName } from "@chitti/core/protocol";
import type { Limits } from "../harness/harness.ts";
import type { WorkerKind } from "./workers.logic.ts";

export const BLOCKED_RETRY_MS = 15 * 60_000;
export const LIMIT_ERROR = /usage limit|rate limit|hit your limit|quota|429|too many requests|credits/i;
export const OUTAGE_ERROR = /\b(?:502|503|504|529)\b|service unavailable|overloaded/i;

export type LimitsByHarness = Partial<Record<HarnessName, Limits | null>>;
export type UnavailableUntil = Partial<Record<HarnessName, number>>;

type Crew = { manager: "opus" | "astra" | null; workers: readonly WorkerKind[]; retryAt: number | null };

export function knownLimitReset(limits: Limits | null | undefined): number | null {
  if (!limits?.blocked) return null;
  const resets = limits.windows.flatMap((window) =>
    window.usedPercent >= 100 && window.resetsAt !== null ? [window.resetsAt] : [],
  );
  if (limits.resetsAt != null) resets.push(limits.resetsAt);
  return resets.length ? Math.max(...resets) : null;
}

export function limitEndsAt(limits: Limits | null | undefined, now: number): number | null {
  if (!limits?.blocked) return null;
  const end = knownLimitReset(limits) ?? limits.at + BLOCKED_RETRY_MS;
  return end > now ? end : null;
}

export function selectCrew(
  limits: LimitsByHarness,
  unavailableUntil: UnavailableUntil,
  installed: readonly HarnessName[],
  now: number,
): Crew {
  const readyAt = (harness: HarnessName) =>
    installed.includes(harness)
      ? Math.max(limitEndsAt(limits[harness], now) ?? now, unavailableUntil[harness] ?? now)
      : Infinity;

  const claude = readyAt("claude");
  const codex = readyAt("codex");
  if (claude <= now) return { manager: "opus", workers: codex <= now ? ["sol", "opus"] : ["opus"], retryAt: null };
  if (codex <= now) return { manager: "astra", workers: ["sol"], retryAt: null };
  const retryAt = Math.min(claude, codex);
  return { manager: null, workers: [], retryAt: Number.isFinite(retryAt) ? retryAt : null };
}
