import type { HarnessName, Subscription } from "@chitti/core/protocol";
import type { Limits, TurnFailure } from "../harness/harness.ts";
import { lostSession } from "./session.logic.ts";
import { WORKER_HARNESS, type WorkerKind } from "./workers.logic.ts";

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

type Usage = Partial<Record<HarnessName, Limits | null>>;

function roomier(
  workers: readonly WorkerKind[],
  first: HarnessName,
  models: Record<HarnessName, WorkerKind>,
  usage: Usage,
  now: number,
): WorkerKind | null {
  const ready: Record<HarnessName, boolean> = { codex: workers.includes("sol"), claude: workers.includes("opus") };
  const second = first === "codex" ? "claude" : "codex";
  if (!ready[first]) return ready[second] ? models[second] : null;
  const used = (harness: HarnessName) =>
    Math.max(
      0,
      ...(usage[harness]?.windows ?? [])
        .filter((window) => window.resetsAt === null || window.resetsAt > now)
        .map((window) => window.usedPercent),
    );
  return ready[second] && used(first) >= 90 && used(second) < used(first) ? models[second] : models[first];
}

export function selectHelper(
  workers: readonly WorkerKind[],
  usage: Usage,
  now: number,
  preference: WorkerKind = "sol",
): WorkerKind | null {
  return roomier(
    workers,
    WORKER_HARNESS[preference],
    { codex: preference === "astra" ? "astra" : "sol", claude: "opus" },
    usage,
    now,
  );
}

export function selectCoder(
  workers: readonly WorkerKind[],
  usage: Usage,
  now: number,
  preference: "opus" | "astra" = "opus",
): "opus" | "astra" | null {
  return roomier(workers, WORKER_HARNESS[preference], { codex: "astra", claude: "opus" }, usage, now) as
    | "opus"
    | "astra"
    | null;
}
