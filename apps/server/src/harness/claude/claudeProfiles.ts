import { createHash } from "node:crypto";
import { BLOCKED_RETRY_MS, knownLimitReset, limitEndsAt } from "../../bots/crew.logic.ts";
import type { Limits, LimitWindow } from "../harness.ts";

export class ClaudeProfile {
  readonly prefix: string;
  private readonly windows = new Map<string, LimitWindow>();
  limits: Limits | null = null;
  private unavailableUntil = 0;

  pause() {
    this.unavailableUntil = Date.now() + BLOCKED_RETRY_MS;
  }

  available(now: number) {
    return this.unavailableUntil <= now && limitEndsAt(this.limits, now) === null;
  }

  constructor(readonly directory?: string) {
    this.prefix = directory ? `claude:${createHash("sha256").update(directory).digest("hex").slice(0, 24)}:` : "";
  }

  environment() {
    const { HOME, PATH, USER, LOGNAME, SHELL, LANG, TMPDIR, LC_ALL, TERM } = process.env;
    return { HOME, PATH, USER, LOGNAME, SHELL, LANG, TMPDIR, LC_ALL, TERM, CLAUDE_CONFIG_DIR: this.directory };
  }

  owns(session: string) {
    return this.prefix ? session.startsWith(this.prefix) : !session.startsWith("claude:");
  }

  record(blocked: boolean, resetsAt: number | null, window?: LimitWindow) {
    const now = Date.now();
    if (!blocked && limitEndsAt(this.limits, now) !== null) return;
    const until = knownLimitReset(this.limits);
    const reset = Math.max(resetsAt ?? 0, until ?? 0);
    for (const [id, sample] of this.windows) {
      if (sample.resetsAt !== null && sample.resetsAt <= now) this.windows.delete(id);
    }
    if (window && (window.resetsAt === null || window.resetsAt > now)) this.windows.set(window.id, window);
    this.limits = {
      harness: "claude",
      windows: [...this.windows.values()],
      blocked,
      at: now,
      ...(blocked && reset > now ? { resetsAt: reset } : {}),
    };
  }
}

export function claudeLimits(profiles: ClaudeProfile[]): Limits | null {
  const now = Date.now();
  if (profiles.length === 1) return profiles[0]!.limits;
  const available = profiles.find((p) => p.available(now));
  if (available) {
    if (available.limits && !available.limits.blocked) return available.limits;
    if (profiles.every((p) => !p.limits)) return null;
    return { harness: "claude", windows: [], blocked: false, at: now };
  }
  if (profiles.some((p) => limitEndsAt(p.limits, now) === null))
    return { harness: "claude", windows: [], blocked: false, at: now };
  const resetsAt = Math.min(...profiles.map((p) => limitEndsAt(p.limits, now)!));
  return { harness: "claude", windows: [], blocked: true, at: now, resetsAt };
}
