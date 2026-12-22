import { knownLimitReset, limitEndsAt } from "../../bots/crew.logic.ts";
import type { Limits, LimitWindow } from "../harness.ts";

export function withTurnLimit(
  previous: Limits | null,
  now: number,
  blocked: boolean,
  resetsAt: number | null,
  window?: LimitWindow,
): Limits {
  if (previous && !blocked && limitEndsAt(previous, now) !== null) return previous;
  const reset = Math.max(resetsAt ?? 0, knownLimitReset(previous) ?? 0);
  const current = (w: LimitWindow) => w.resetsAt === null || w.resetsAt > now;
  const windows = [
    ...(previous?.windows ?? []).filter((w) => current(w) && w.id !== window?.id),
    ...(window && current(window) ? [window] : []),
  ];
  return { harness: "claude", windows, blocked, at: now, ...(blocked && reset > now ? { resetsAt: reset } : {}) };
}

export function fromUsage(windows: LimitWindow[], now: number): Limits {
  return { harness: "claude", windows, blocked: windows.some((w) => w.usedPercent >= 100), at: now };
}
