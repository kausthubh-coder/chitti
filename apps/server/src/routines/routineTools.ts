import { Trigger } from "@chitti/core/protocol";
import { describeTrigger } from "@chitti/core/schedule.logic";
import { watchNeeds } from "@chitti/core/signals.logic";
import { z } from "zod";
import type { EventLog } from "../events/eventLog.ts";
import { defineTool } from "../tools/gateway.ts";

export function routineTools(log: EventLog, newId: () => string) {
  const add = defineTool({
    name: "add_routine",
    description:
      "Set up something you'll do without being asked: on a schedule ('Morning cleanup' every day at 07:00; 24-hour local time on his Mac, Eastern; days: 0=Sunday..6=Saturday), or when something you watch for arrives: a new email in a Gmail account you can use (kind gmail, optionally from a sender or '*@domain' and mentioning some words) or a notification on his phone from an app (kind phone.notification; needs the Notifications phone plugin). Watch narrowly: you get a turn for each match and he hears from you only when you decide it matters.",
    input: z.object({
      title: z.string().min(1).max(60),
      prompt: z.string().min(1).max(1000).describe("What to do each time, written as an instruction to yourself"),
      schedule: Trigger,
    }),
    async run({ title, prompt, schedule }, { botId }) {
      const needs = watchNeeds(log.state().bots[botId]?.bot.apps ?? [], schedule);
      if (needs) return `You can't watch that: you don't have ${needs}. Kausthubh can give it to you first.`;
      log.append({
        type: "routine.added",
        routine: { id: newId(), botId, title, prompt, schedule, enabled: true, createdAt: Date.now(), lastRunAt: null },
      });
      return `Routine saved: ${title}, ${describeTrigger(schedule)}.`;
    },
  });

  const list = defineTool({
    name: "list_routines",
    description: "List your routines: their schedules, or what they watch for.",
    input: z.object({}),
    async run(_, { botId }) {
      const mine = Object.values(log.state().routines).filter((r) => r.botId === botId);
      if (!mine.length) return "No routines yet.";
      return mine.map((r) => `- ${r.title}: ${describeTrigger(r.schedule)}${r.enabled ? "" : " (paused)"}`).join("\n");
    },
  });

  return [add, list];
}
