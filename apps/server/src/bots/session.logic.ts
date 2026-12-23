import { nameOf } from "@chitti/core/bots.logic";
import { andList, cardAsked } from "@chitti/core/chat.logic";
import type { AppState, BotState, ChatItemOf, SessionState } from "@chitti/core/protocol";
import { questionOf, waitingOn } from "@chitti/core/questions.logic";
import { callsSince } from "../calls/calls.logic.ts";
import { toldThreads } from "../t3/t3.logic.ts";
import { clip, dayAndTime } from "../text.logic.ts";
import { jobNote } from "./instructions.logic.ts";
import { routinesSince } from "./record.logic.ts";

export const IDLE_COMPACT_MS = 55 * 60_000;

export const WORKING_WINDOW_TOKENS = 400_000;
export const IDLE_SHARE = 0.7;
export const FULL_SHARE = 0.85;

export const workingWindow = (windowTokens: number | null | undefined) =>
  Math.min(windowTokens || WORKING_WINDOW_TOKENS, WORKING_WINDOW_TOKENS);

export function nearlyFull({ usedTokens, windowTokens }: Pick<SessionState, "usedTokens" | "windowTokens">): boolean {
  return usedTokens >= workingWindow(windowTokens) * IDLE_SHARE;
}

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

export type Told = {
  session: string;
  botId: string;
  thread: string;
  standing: string;
  role: string;
  seq: number;
  at: number;
};

export type Sessions = {
  told: (session: string) => Told | null;
  last: (botId: string, thread: string) => Told | null;
  tell: (told: Told) => void;
  forget: (botId: string) => void;
};

export function sessionsInMemory(): Sessions {
  const rows = new Map<string, Told>();
  return {
    told: (session) => rows.get(session) ?? null,
    last: (botId, thread) =>
      [...rows.values()]
        .filter((row) => row.botId === botId && row.thread === thread)
        .reduce<Told | null>((latest, row) => (latest && latest.at > row.at ? latest : row), null),
    tell: (row) => void rows.set(row.session, row),
    forget: (botId) => {
      for (const row of rows.values()) if (row.botId === botId) rows.delete(row.session);
    },
  };
}

export const fingerprint = (text: string) => Bun.hash(text).toString(36);

export function changedInstructions(before: Told | null, standing: string, role: string): string {
  return (
    (before?.standing === fingerprint(standing)
      ? ""
      : `\n\nYour standing instructions changed. They now read:\n${standing}`) +
    (before && before.role !== fingerprint(role) ? jobNote(role) : "")
  );
}

export function elsewhereSince(state: AppState, botId: string, before: Told | null, missed: boolean): string {
  return (
    (before && !missed ? callsSince(state, botId, before.seq) + routinesSince(state, botId, before.at) : "") +
    toldThreads(
      Object.values(state.t3Threads).filter((thread) => thread.botId === botId),
      before?.at ?? state.bots[botId]?.resetAt ?? 0,
    )
  );
}

const STALE_CARD_MS = 3 * 60 * 60_000;

export function staleCards(state: AppState, botId: string, now = Date.now()): string {
  return Object.values(state.cards)
    .filter(
      (card) =>
        card.botId === botId &&
        card.status === "open" &&
        card.waiter.kind === "message" &&
        card.type !== "approval" &&
        now - (card.postedAt ?? now) >= STALE_CARD_MS,
    )
    .map(
      (card) =>
        `\n[He still sees your card from ${dayAndTime(card.postedAt ?? now)}: "${clip(cardAsked(card.card), 120)}". If any of it is no longer true, call close_card with ${card.id}.]`,
    )
    .join("");
}

const LEFT_OPEN_MS = 14 * 24 * 60 * 60_000;
const LEFT_OPEN_SHOWN = 5;

function stepAsked({ card, waiter }: ChatItemOf<"card">): string | null {
  if (card.type === "blocked") return `step ${card.target ?? card.reason}`;
  if (!questionOf(card)) return null;
  const decision = waiter?.kind === "message" ? waiter.decisionId : undefined;
  return decision ? `decision ${decision}` : `question ${cardAsked(card).trim().toLowerCase()}`;
}

export function leftOpen(state: AppState, botId: string, now = Date.now()): string {
  const open = new Map<string, string>();
  for (const item of state.bots[botId]?.items ?? []) {
    if (item.kind !== "card" || now - item.at > LEFT_OPEN_MS) continue;
    const step = stepAsked(item);
    if (!step) continue;
    open.delete(step);
    if (item.answer?.type !== "dismissed" || item.closed?.by !== "you" || item.closed.why !== "answer") continue;
    const names = item.waiter ? waitingOn(item.waiter) : [];
    open.set(step, `"${clip(cardAsked(item.card), 120)}"${names.length ? ` (${andList(names)})` : ""}`);
  }
  const lines = [...open.values()].slice(-LEFT_OPEN_SHOWN);
  return lines.length
    ? `\n[Left open: ${lines.join("; ")}. He closed ${lines.length === 1 ? "this" : "these"} without answering. If his message is about that work and nothing settled it since, offer it once, in one line. Otherwise leave it out.]`
    : "";
}

const OTHERS_SHOWN = 3;

function doing(s: BotState): string {
  const work = s.works?.find((w) => !w.stopping);
  if (work) return work.task;
  const origin = s.turn?.origin;
  if (origin?.type === "routine") return origin.title ?? "";
  const asked = s.items.findLast((item) => item.kind === "user");
  return asked?.kind === "user" && !asked.privateToChat ? asked.text : "";
}

export function othersWorking(state: AppState, botId: string): string {
  const others = Object.values(state.bots).filter(
    (s) => s.bot.id !== botId && ((s.turn && !s.turn.stopped) || s.works?.length),
  );
  if (!others.length) return "";
  const names = others.slice(0, OTHERS_SHOWN).map((s) => {
    const about = clip(doing(s), 70);
    return nameOf(state, s.bot.id) + (about ? ` on "${about}"` : "");
  });
  return `\n[Other bots working right now: ${names.join("; ")}]`;
}
