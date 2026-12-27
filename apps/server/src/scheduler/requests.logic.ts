import type { AppState, EventBody, Routine } from "@chitti/core/protocol";
import { isRunning } from "@chitti/core/routineView.logic";
import { fromLocalTime } from "@chitti/core/schedule.logic";
import { fullTime } from "../text.logic.ts";

export function queueRoutine(state: AppState, routine: Routine, sourceId: string): EventBody | null {
  const { botId, id: routineId, title, prompt, schedule } = routine;
  const bot = state.bots[botId];
  if (!bot || bot.bot.paused) return null;
  if (bot.queue?.some((entry) => entry.routine?.routineId === routineId)) return null;
  if (isRunning(state, routineId)) return null;
  const manual = sourceId.startsWith("manual:");
  const kindNote =
    schedule.kind === "once" && !manual
      ? `\nIt runs only once and was set for ${fullTime(fromLocalTime(schedule.at))}. If that was more than a few minutes ago, say when it was due.`
      : schedule.kind === "every"
        ? `\nIf this repeats only until something happens and it has happened, tell him and turn the routine off: manage_chitti with routine.update, routineId ${routineId} and enabled false.`
        : "";
  const report =
    manual || schedule.kind === "once"
      ? "When you're done, tell Kausthubh in one or two short sentences what you did."
      : "If the check succeeded and there's nothing to report, reply with exactly [quiet] unless Kausthubh asked for an update every time. Otherwise tell him what you did or what went wrong in one or two short sentences.";
  return {
    type: "queue.changed",
    botId,
    queue: [
      ...(bot.queue ?? []),
      {
        itemId: null,
        images: [],
        text: `It's time for your routine "${title}". ${prompt}${kindNote}\n${report}`,
        routine: { routineId, title, causes: [{ type: "schedule", sourceId }] },
        origin: { type: "routine", routineId, title },
      },
    ],
  };
}

export function routineCommandEvents(state: AppState, events: EventBody[]): EventBody[] {
  const event = events[0];
  if (!event) return events;
  if (event.type === "routine.ran") {
    const queued = queueRoutine(
      state,
      state.routines[event.routineId]!,
      `${event.source ?? "schedule"}:${state.seq + 1}`,
    );
    return queued ? [...events, queued] : [];
  }
  if (event.type !== "routine.removed" && event.type !== "routine.updated") return events;
  const routine = state.routines[event.routineId];
  if (!routine) return events;
  const { botId } = routine;
  const pending = state.bots[botId]?.queue;
  if (!pending?.length) return events;
  if (event.type === "routine.updated") {
    const patch = event.patch;
    if (
      !(routine.enabled && patch.enabled === false) &&
      (patch.title ?? routine.title) === routine.title &&
      (patch.prompt ?? routine.prompt) === routine.prompt &&
      (!patch.schedule || JSON.stringify(patch.schedule) === JSON.stringify(routine.schedule))
    )
      return events;
  }
  const queue = pending.filter((entry) => entry.routine?.routineId !== routine.id || entry.routineRunIds);
  return queue.length === pending.length ? events : [...events, { type: "queue.changed", botId, queue }];
}
