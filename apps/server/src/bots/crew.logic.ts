import type { HarnessName } from "@chitti/core/protocol";
import type { Limits } from "../harness/harness.ts";
import type { WorkerKind, WorkType } from "./workers.logic.ts";

export const BLOCKED_RETRY_MS = 15 * 60_000;
export const UNCONFIRMED_TURN =
  "The provider stopped before confirming the result. Check what happened before trying again.";
export const LIMIT_ERROR =
  /usage limit|rate[_ ]limit|hit your (?:weekly |session )?limit|quota|\b429\b|too many requests|credits/i;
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
  preferred: "opus" | "astra" = "opus",
): Crew {
  const readyAt = (harness: HarnessName) =>
    installed.includes(harness)
      ? Math.max(limitEndsAt(limits[harness], now) ?? now, unavailableUntil[harness] ?? now)
      : Infinity;

  const claude = readyAt("claude");
  const codex = readyAt("codex");
  if (claude <= now && codex <= now) return { manager: preferred, workers: ["sol", "opus"], retryAt: null };
  if (claude <= now) return { manager: "opus", workers: ["opus"], retryAt: null };
  if (codex <= now) return { manager: "astra", workers: ["sol"], retryAt: null };
  const retryAt = Math.min(claude, codex);
  return { manager: null, workers: [], retryAt: Number.isFinite(retryAt) ? retryAt : null };
}

export function selectWorker(
  workers: readonly WorkerKind[],
  requested: WorkerKind | undefined,
  workType: WorkType | undefined,
  limits: LimitsByHarness,
  now: number,
  preference?: WorkerKind,
): WorkerKind | null {
  const codex = workers.includes("sol");
  const claude = workers.includes("opus");
  if (!codex && !claude) return null;
  if (!codex) return "opus";
  const bounded = !workType || workType === "computer" || workType === "execution";
  if (requested === "astra" || (requested === "sol" && bounded)) return requested;
  if (requested === "opus") return claude ? "opus" : "astra";
  if (!requested && preference && (preference !== "sol" || bounded) && (preference !== "opus" || claude)) {
    const preferred = preference === "opus" ? "claude" : "codex";
    const other = preferred === "claude" ? "codex" : "claude";
    if (!claude || pressure(preferred) < 90 || pressure(preferred) <= pressure(other)) return preference;
    if (workType !== "computer") return other === "claude" ? "opus" : bounded ? "sol" : "astra";
  }
  if (!workType || workType === "computer") return "sol";
  if (!claude) return workType === "execution" ? "sol" : "astra";
  function pressure(harness: HarnessName) {
    return Math.max(
      0,
      ...(limits[harness]?.windows ?? [])
        .filter((w) => w.resetsAt === null || w.resetsAt > now)
        .map((w) => w.usedPercent),
    );
  }
  const opus = pressure("claude");
  const gpt = pressure("codex");
  if (workType === "execution") return gpt >= 90 && opus < gpt ? "opus" : "sol";
  return opus >= 90 && gpt < opus ? "astra" : "opus";
}
