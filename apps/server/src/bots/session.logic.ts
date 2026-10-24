import type { SessionState } from "@chitti/core/protocol";

export const ROTATE_IDLE_MS = 8 * 3_600_000;
export const ROTATE_CONTEXT = 0.85;

export function shouldRotate(session: SessionState | undefined, now: number): boolean {
  if (!session) return false;
  if (now - session.lastTurnAt >= ROTATE_IDLE_MS) return true;
  return session.windowTokens !== null && session.usedTokens / session.windowTokens >= ROTATE_CONTEXT;
}
