import { nameOf } from "@chitti/core/bots.logic";
import type { AppState, SessionState } from "@chitti/core/protocol";
import { callsSince } from "../calls/calls.logic.ts";
import { memoryBlock, memoryNote } from "../memory/memory.logic.ts";
import { instructionsNote, PRIMARY_ROLE } from "./instructions.logic.ts";

export const IDLE_COMPACT_MS = 55 * 60_000;

export const IDLE_COMPACT_MIN_TOKENS = 50_000;

export function sessionReason(previous: SessionState | undefined): "first" | "lost" {
  return previous ? "lost" : "first";
}

const LOST_SESSION = /no conversation found|session .*not found|no rollout found|thread not found/i;

export function lostSession(error: string | null): boolean {
  return Boolean(error && LOST_SESSION.test(error));
}

export type Seen = {
  seq: number;
  at: number;
  sources: string;
  instructions: string;
  name: string;
  primary: boolean;
  access: string;
};

export function seenNow(state: AppState, botId: string, now = Date.now()): Seen {
  return {
    seq: state.seq,
    sources: JSON.stringify(
      (state.bots[botId]?.bot.memoryFrom ?? []).toSorted().map((id) => [id, state.bots[id]?.createdSeq]),
    ),
    at: now,
    instructions: state.bots[botId]?.bot.instructions ?? "",
    name: nameOf(state, botId),
    primary: state.bots[botId]?.bot.primary === true,
    access: JSON.stringify({
      apps: state.bots[botId]?.bot.apps.toSorted(),
      inbox: state.bots[botId]?.bot.handoffFrom?.toSorted() ?? null,
      plugins: Object.entries(state.plugins)
        .filter(([, on]) => on)
        .map(([id]) => id)
        .sort(),
    }),
  };
}

export function catchUp(
  state: AppState,
  botId: string,
  before: Seen | undefined,
  now = Date.now(),
  role: "manager" | "worker" = "manager",
): string {
  const { instructions, name, sources, primary, access } = seenNow(state, botId, now);
  const accessChanged = before !== undefined && before.sources !== sources;
  const changed = before !== undefined && before.instructions !== instructions;
  const renamed = before !== undefined && before.name !== name;
  return (
    (accessChanged
      ? "\n\nMemory access changed. Disregard previous memory, including facts from sources you can no longer read. Use only the following snapshot or a fresh recall." +
        memoryBlock(state, botId, now)
      : memoryNote(state, botId, before?.seq ?? 0, before?.at ?? now, now)) +
    (before && before.access !== access
      ? "\n\nAvailable connections or bot permissions changed. Check your tools and current grants again. A previous grant cannot authorize this action."
      : "") +
    (role === "manager" && before && before.primary !== primary
      ? "\n\n" +
        (primary
          ? PRIMARY_ROLE
          : "You are no longer the primary bot. Continue this chat and existing assignments within their original limits.")
      : "") +
    (renamed ? `\n\nKausthubh renamed you to "${name}". Go by that name from now on.` : "") +
    (changed ? instructionsNote(instructions) : "") +
    callsSince(state, botId, before?.seq ?? 0)
  );
}
