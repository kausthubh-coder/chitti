import { activity, stampLabel } from "./chat.logic.ts";
import { plainMarkdown } from "./markdown.logic.ts";
import type { AppState, BotState, LivePage, LivePageState, PageShare, RoutineRunStatus } from "./protocol.ts";

type Pages = Pick<AppState, "pages">;

function changed(
  { pages }: Pages,
  wanted: (page: LivePageState) => boolean,
  next: (page: LivePageState) => LivePageState | null,
): Pages {
  if (!pages || !Object.values(pages).some(wanted)) return {};
  return {
    pages: Object.fromEntries(
      Object.entries(pages).flatMap(([id, page]) => {
        const kept = wanted(page) ? next(page) : page;
        return kept ? [[id, kept]] : [];
      }),
    ),
  };
}

export const saved = ({ pages }: Pages, page: LivePage): Pages => {
  const share = pages?.[page.id]?.share;
  return { pages: { ...pages, [page.id]: share ? { ...page, share } : page } };
};

export const shared = (state: Pages, pageId: string, share: PageShare | null): Pages =>
  changed(
    state,
    (page) => page.id === pageId,
    ({ share: _, ...page }) => (share ? { ...page, share } : page),
  );

export const refreshStarted = (state: Pages, routineId: string, runId: string): Pages =>
  changed(
    state,
    (page) => page.routineId === routineId,
    (page) => ({ ...page, updating: runId }),
  );

export const refreshEnded = (
  state: Pages,
  run: { id: string; at: number; status: RoutineRunStatus; reason: string },
): Pages =>
  changed(
    state,
    (page) => page.updating === run.id,
    ({ updating: _, ...page }) => ({
      ...page,
      problem: { at: run.at, reason: run.status === "done" ? "It finished without updating the page." : run.reason },
    }),
  );

export const withoutRoutine = (state: Pages, routineId: string): Pages =>
  changed(
    state,
    (page) => page.routineId === routineId,
    ({ routineId: _, updating: __, problem: ___, ...page }) => page,
  );

export const withoutBot = (state: Pages, botId: string): Pages =>
  changed(
    state,
    (page) => page.botId === botId,
    () => null,
  );

export function pageTime(at: number, now: number): string {
  const { day, time } = stampLabel(at, now);
  return day === "Today" || day === "Yesterday" ? `${day.toLowerCase()}, ${time}` : `${day} ${time}`;
}

export function pageStatus(page: LivePageState, now: number): string {
  if (page.updating) return "Updating…";
  if (page.problem)
    return `Couldn't update ${pageTime(page.problem.at, now)}. This is from ${pageTime(page.updatedAt, now)}.`;
  return `Updated ${pageTime(page.updatedAt, now)}`;
}

export function doingSince(s: BotState, since: number): string | null {
  if (s.turn) return activity(s, false) || "Working…";
  const said = s.items.findLast((item) => item.kind === "bot" && item.at > since);
  return said?.kind === "bot" ? plainMarkdown(said.text) : null;
}
