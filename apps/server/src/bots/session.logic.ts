import { nameOf } from "@chitti/core/bots.logic";
import type { AppState, SessionState } from "@chitti/core/protocol";
import { callsSince } from "../calls/calls.logic.ts";
import { memoryBlock, memoryNote } from "../memory/memory.logic.ts";
import { toldThreads } from "../t3/t3.logic.ts";
import { assignmentContext, instructionsNote, PRIMARY_ROLE, screenInstructions } from "./instructions.logic.ts";

export const IDLE_COMPACT_MS = 55 * 60_000;

export const IDLE_COMPACT_MIN_TOKENS = 50_000;

const TOLD_BEFORE_MS = 24 * 60 * 60_000;

export function jobOpen(state: AppState, botId: string): boolean {
  const bot = state.bots[botId];
  return (
    !!bot &&
    (!!bot.queue?.length ||
      !!bot.reports?.length ||
      !!bot.works?.length ||
      Object.values(state.cards).some(
        (card) => card.botId === botId && card.status === "open" && card.waiter.kind === "message",
      ) ||
      Object.values(state.handoffs).some(
        (asked) => asked.from === botId && !asked.messageOnly && asked.answer === null && !asked.closed,
      ) ||
      Object.values(state.t3Threads).some(
        (thread) =>
          thread.botId === botId && (thread.waiting || ["queued", "running", "waiting"].includes(thread.status)),
      ))
  );
}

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
  job: string;
  screen: string;
  name: string;
  primary: boolean;
  access: string;
  assignments: string;
};

export function seenNow(state: AppState, botId: string, now = Date.now()): Seen {
  const bot = state.bots[botId]?.bot;
  return {
    seq: state.seq,
    sources: JSON.stringify(
      (state.bots[botId]?.bot.memoryFrom ?? []).toSorted().map((id) => [id, state.bots[id]?.createdSeq]),
    ),
    at: now,
    instructions: bot?.instructions ?? "",
    job: bot?.about.trim() ?? "",
    screen: bot ? screenInstructions(bot).join(" ") : "",
    name: nameOf(state, botId),
    primary: state.bots[botId]?.bot.primary === true,
    assignments: assignmentContext(state, botId),
    access: JSON.stringify({
      apps: state.bots[botId]?.bot.apps.toSorted(),
      coding: bot?.coding,
      inbox: state.bots[botId]?.bot.handoffFrom?.toSorted() ?? null,
      plugins: Object.entries(state.plugins)
        .filter(([, on]) => on)
        .map(([id]) => id)
        .sort(),
    }),
  };
}

export function codingNote(state: AppState, botId: string, since = Date.now() - TOLD_BEFORE_MS): string {
  return toldThreads(
    Object.values(state.t3Threads).filter((thread) => thread.botId === botId),
    since,
  );
}

export function catchUp(
  state: AppState,
  botId: string,
  before: Seen | undefined,
  now = Date.now(),
  role: "manager" | "worker" = "manager",
): string {
  const { instructions, name, sources, primary, access, job, screen, assignments } = seenNow(state, botId, now);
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
    (before && before.screen !== screen
      ? `\n\nScreen settings changed. Check which tools are available and keep all approval requirements. ${screen}`.trimEnd()
      : "") +
    (before && before.job !== job
      ? job
        ? `\n\nYour job changed. Replace the previous description with this one.\n${job}`
        : "\n\nYour job description was cleared. Disregard the previous description."
      : "") +
    (role === "manager" && before && before.primary !== primary
      ? "\n\n" +
        (primary
          ? PRIMARY_ROLE
          : "You are no longer the primary bot. Continue this chat and existing assignments within their original limits.")
      : "") +
    (renamed ? `\n\nKausthubh renamed you to "${name}". Go by that name from now on.` : "") +
    (changed ? instructionsNote(instructions) : "") +
    (role === "manager" && before?.assignments !== assignments ? assignments : "") +
    callsSince(state, botId, before?.seq ?? 0) +
    (role === "manager" ? codingNote(state, botId, before?.at ?? now - TOLD_BEFORE_MS) : "")
  );
}
