import type { HarnessName, Subscription } from "@chitti/core/protocol";
import type { Limits, TurnFailure } from "../harness/harness.ts";
import { lostSession } from "./session.logic.ts";
import type { WorkerKind, WorkType } from "./workers.logic.ts";

export const BLOCKED_RETRY_MS = 15 * 60_000;
export const UNCONFIRMED_TURN =
  "The provider stopped before confirming the result. Check what happened before trying again.";
export const LIMIT_ERROR =
  /usage limit|rate[_ ]limit|hit your (?:weekly |session )?limit|quota|\b429\b|too many requests|credits/i;
export const OUTAGE_ERROR = /\b(?:502|503|504|529)\b|service unavailable|overloaded/i;

export type Access = { limits: Limits | null; downUntil: number; signedIn: boolean | null };

export type Crew = {
  manager: Subscription | null;
  logins: Partial<Record<HarnessName, Subscription>>;
  workers: readonly WorkerKind[];
  retryAt: number | null;
};

export function failureFrom(error: string | null): TurnFailure {
  if (error === UNCONFIRMED_TURN) return "unconfirmed";
  if (error && LIMIT_ERROR.test(error)) return "limit";
  if (error && OUTAGE_ERROR.test(error)) return "outage";
  return lostSession(error) ? "session" : "failed";
}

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

export function blockedAt(limits: Limits | null, harness: HarnessName, now: number): Limits {
  const ahead = (resetsAt: number | null | undefined) => resetsAt == null || resetsAt > now;
  const { resetsAt, ...known } = limits ?? { windows: [] };
  return {
    ...known,
    harness,
    windows: known.windows.filter((window) => ahead(window.resetsAt)),
    blocked: true,
    at: now,
    ...(resetsAt != null && ahead(resetsAt) ? { resetsAt } : {}),
  };
}

export function readyAt(access: Access | undefined, now: number): number {
  if (!access) return now;
  if (access.signedIn === false) return Infinity;
  return Math.max(limitEndsAt(access.limits, now) ?? now, access.downUntil);
}

export function selectCrew(
  subscriptions: readonly Subscription[],
  access: Readonly<Record<string, Access>>,
  now: number,
  preferred: "opus" | "astra" = "opus",
): Crew {
  const ready = subscriptions.filter(({ id }) => readyAt(access[id], now) <= now);
  const claude = ready.find(({ harness }) => harness === "claude");
  const codex = ready.find(({ harness }) => harness === "codex");
  const manager = (preferred === "opus" ? (claude ?? codex) : (codex ?? claude)) ?? null;
  const retryAt = Math.min(...subscriptions.map(({ id }) => readyAt(access[id], now)));
  return {
    manager,
    logins: { ...(claude ? { claude } : {}), ...(codex ? { codex } : {}) },
    workers: [...(codex ? (["sol"] as const) : []), ...(claude ? (["opus"] as const) : [])],
    retryAt: !manager && Number.isFinite(retryAt) ? retryAt : null,
  };
}

export function selectWorker(
  workers: readonly WorkerKind[],
  requested: WorkerKind | undefined,
  workType: WorkType | undefined,
  limits: Partial<Record<HarnessName, Limits | null>>,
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
