import { nameOf } from "@chitti/core/bots.logic";
import type { AppState, SessionState } from "@chitti/core/protocol";
import { callsSince } from "../calls/calls.logic.ts";
import { memoryNote } from "../memory/memory.logic.ts";
import { instructionsNote } from "./instructions.logic.ts";

export const IDLE_COMPACT_MS = 55 * 60_000;

export const IDLE_COMPACT_MIN_TOKENS = 50_000;

export function sessionReason(previous: SessionState | undefined): "first" | "lost" {
  return previous ? "lost" : "first";
}

const LOST_SESSION = /no conversation found|session .*not found|no rollout found|thread not found/i;

export function lostSession(error: string | null): boolean {
  return Boolean(error && LOST_SESSION.test(error));
}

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
