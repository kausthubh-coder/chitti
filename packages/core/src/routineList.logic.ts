import { attentionOf } from "./attention.logic.ts";
import { nameOf } from "./bots.logic.ts";
import { cardAsked } from "./chat.logic.ts";
import { routineOf } from "./origin.logic.ts";
import type { AppState, Card, Routine } from "./protocol.ts";
import { lastRun, nextLine, scheduleOf } from "./routineView.logic.ts";
import { describeTrigger, nextRun } from "./schedule.logic.ts";
import { watchStopReason } from "./signals.logic.ts";

export type RoutineGroup = "look" | "next" | "paused";

export type RoutineRow = {
  routine: Routine;
  group: RoutineGroup;
  when: string;
  status: string;
  problems: string[];
  waitingCard: string | null;
};

export const ROUTINE_GROUPS: readonly { group: RoutineGroup; label: string }[] = [
  { group: "look", label: "Needs a look" },
  { group: "next", label: "Coming up" },
  { group: "paused", label: "Paused" },
];

const GROUP_ORDER = ROUTINE_GROUPS.map(({ group }) => group);

const askedBy = (card: Card) => ("origin" in card && card.origin ? routineOf(card.origin) : undefined);

function waitingFor(state: AppState, routine: Routine): { id: string; asked: string } | null {
  const waiting = attentionOf(state).find(
    ({ card: { id, card } }) => (state.cards[id]?.routineId ?? askedBy(card)) === routine.id,
  );
  return waiting ? { id: waiting.card.id, asked: cardAsked(waiting.card.card) } : null;
}

function rowOf(state: AppState, routine: Routine, now: number) {
  const bot = state.bots[routine.botId]?.bot;
  const botPaused = bot?.paused === true;
  const live = routine.enabled && !botPaused;
  const waiting = waitingFor(state, routine);
  const running = Object.values(state.activeRoutineRuns ?? {}).some(({ routineId }) => routineId === routine.id);
  const last = lastRun(state, routine, now);
  const stopped = live ? watchStopReason(state, routine.botId, bot?.apps ?? [], routine.schedule) : null;
  const schedule = scheduleOf(routine);
  const problems = [
    last?.failed ? last.text : null,
    waiting ? `Waiting for you: ${waiting.asked}` : null,
    stopped?.text,
  ].filter((text) => typeof text === "string");
  const status = [
    running && !waiting ? "Running now" : null,
    !routine.enabled
      ? problems.length
        ? "Paused"
        : null
      : botPaused
        ? `${nameOf(state, routine.botId)} is paused`
        : null,
    live && schedule ? nextLine(routine, now) : null,
    last && !last.failed && !running ? last.text : null,
  ].filter(Boolean);
  const row: RoutineRow = {
    routine,
    group: problems.length ? "look" : live ? "next" : "paused",
    when: `${nameOf(state, routine.botId)} · ${describeTrigger(routine.schedule)}`,
    status: status.join(" · "),
    problems,
    waitingCard: waiting?.id ?? null,
  };
  return {
    row,
    urgency: last?.failed ? 0 : waiting ? 1 : 2,
    next: live && schedule ? nextRun(schedule, now) : Number.MAX_VALUE,
  };
}

export function routineRows(state: AppState, now: number): RoutineRow[] {
  return Object.values(state.routines)
    .map((routine) => rowOf(state, routine, now))
    .sort(
      (a, b) =>
        GROUP_ORDER.indexOf(a.row.group) - GROUP_ORDER.indexOf(b.row.group) ||
        a.urgency - b.urgency ||
        a.next - b.next ||
        a.row.routine.title.localeCompare(b.row.routine.title),
    )
    .map(({ row }) => row);
}
