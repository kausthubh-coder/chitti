import { stampLabel } from "./chat.logic.ts";
import type { LivePageState, RoutineRunStatus } from "./protocol.ts";

type Pages = Record<string, LivePageState> | undefined;

function changed(pages: Pages, wanted: (page: LivePageState) => boolean, next: (page: LivePageState) => LivePageState) {
  if (!pages || !Object.values(pages).some(wanted)) return pages;
  return Object.fromEntries(Object.entries(pages).map(([id, page]) => [id, wanted(page) ? next(page) : page]));
}

export const refreshStarted = (pages: Pages, routineId: string, runId: string): Pages =>
  changed(
    pages,
    (page) => page.routineId === routineId,
    (page) => ({ ...page, updating: runId }),
  );

export const refreshEnded = (
  pages: Pages,
  run: { id: string; at: number; status: RoutineRunStatus; reason: string },
): Pages =>
  changed(
    pages,
    (page) => page.updating === run.id,
    ({ updating: _, ...page }) => ({
      ...page,
      problem: { at: run.at, reason: run.status === "done" ? "It finished without updating the page." : run.reason },
    }),
  );

export const withoutRoutine = (pages: Pages, routineId: string): Pages =>
  changed(
    pages,
    (page) => page.routineId === routineId,
    ({ routineId: _, updating: __, problem: ___, ...page }) => page,
  );

function when(at: number, now: number): string {
  const { day, time } = stampLabel(at, now);
  return day === "Today" || day === "Yesterday" ? `${day.toLowerCase()}, ${time}` : `${day} ${time}`;
}

export function pageStatus(page: LivePageState, now: number): string {
  if (page.updating) return "Updating…";
  if (page.problem) return `Couldn't update ${when(page.problem.at, now)}. This is from ${when(page.updatedAt, now)}.`;
  return `Updated ${when(page.updatedAt, now)}`;
}
