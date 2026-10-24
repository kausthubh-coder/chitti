import { Schedule } from "@chitti/core/protocol";
import { describeSchedule } from "@chitti/core/schedule.logic";
import { z } from "zod";
import type { EventLog } from "../events/eventLog.ts";
import { defineTool } from "../tools/gateway.ts";

export function routineTools(log: EventLog, newId: () => string) {
  const add = defineTool({
    name: "add_routine",
    description:
      "Set up something you'll do on a schedule without being asked, e.g. 'Morning cleanup' every day at 07:00. Times are 24-hour local time on his Mac (Eastern). days: 0=Sunday..6=Saturday.",
    input: z.object({
      title: z.string().min(1).max(60),
      prompt: z.string().min(1).max(1000).describe("What to do each time, written as an instruction to yourself"),
      schedule: Schedule,
    }),
    async run({ title, prompt, schedule }, { botId }) {
      log.append({
        type: "routine.added",
        routine: { id: newId(), botId, title, prompt, schedule, enabled: true, createdAt: Date.now(), lastRunAt: null },
      });
      return `Routine saved: ${title}, ${describeSchedule(schedule)}.`;
    },
  });

  const list = defineTool({
    name: "list_routines",
    description: "List your routines and their schedules.",
    input: z.object({}),
    async run(_, { botId }) {
      const mine = Object.values(log.state().routines).filter((r) => r.botId === botId);
      if (!mine.length) return "No routines yet.";
      return mine.map((r) => `- ${r.title}: ${describeSchedule(r.schedule)}${r.enabled ? "" : " (paused)"}`).join("\n");
    },
  });

  return [add, list];
}
