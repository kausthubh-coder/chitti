import { WorkLabel } from "@chitti/core/protocol";
import { z } from "zod";
import type { EventLog } from "../events/eventLog.ts";
import { defineTool } from "../tools/gateway.ts";
import { HISTORY_EVENTS, historyEntries, historyPage } from "./history.logic.ts";
import type { WorkRequest } from "./runner.ts";
import { MAX_WORKERS, WORKER_KINDS } from "./workers.logic.ts";

export type WorkDesk = {
  work(botId: string, request: WorkRequest): Promise<string>;
  stopWork(botId: string, worker?: string): string;
};

const WorkerName = z
  .string()
  .max(16)
  .describe("A worker's name from an earlier work result: sol, sol-2, sol-3, opus, opus-2 or opus-3");

export function botTools(log: EventLog, desk: WorkDesk) {
  const chatHistory = defineTool({
    name: "chat_history",
    description:
      "Read older messages in this chat: search by words, or page back from a message id or a date. Each line starts with the message id in brackets, so you can refer or reply to it. Use it when he mentions something you no longer have in front of you.",
    input: z.object({
      query: z.string().max(200).optional().describe("Words that must all appear, e.g. 'cloudflare renewal'"),
      before: z
        .string()
        .max(64)
        .optional()
        .describe("A message id from an earlier result, or a date like 2026-10-20, to page further back"),
      limit: z.number().int().min(1).max(50).optional().describe("How many messages, newest last (default 20)"),
    }),
    async run(args, { botId }) {
      return historyPage(historyEntries(log.ofTypes([...HISTORY_EVENTS], 0), botId), args);
    },
  });

  const work = defineTool({
    name: "work",
    managerOnly: true,
    description: `Hand a task to one of your workers. Each has this bot's folder, Chrome, the chitti tools and the bot's skills. model sol (the default) is GPT-6.1 Sol: best for hands-on work on websites and Mac apps, sign-ins, forms and research across many pages. model opus is another Opus session: best for work that is mostly thinking and writing, like drafting, checking another worker's result, planning, or reading long documents or code. Up to ${MAX_WORKERS} can run at once, but use one unless the job splits into independent parts that each take real time; a quick lookup stays with one worker. It returns right away with the worker's name; each report arrives later as a message starting with that worker's tag, like [Sol] or [Sol 2]. Pass worker with a running worker's name to give it an update, or with an idle one's name to give it a follow-up in the same thread.`,
    input: z.object({
      task: z
        .string()
        .min(3)
        .max(8000)
        .describe(
          "A brief like you'd give a coworker: what's wanted, what you already know, what done looks like, and what needs his approval first",
        ),
      model: z.enum(WORKER_KINDS).optional().describe("sol (default) for hands-on work, opus for thinking and writing"),
      label: WorkLabel.optional().describe("A 2–3 word title Kausthubh can see while the job runs, e.g. Laptop stands"),
      worker: WorkerName.optional(),
    }),
    async run(request, { botId }) {
      return desk.work(botId, request);
    },
  });

  const stopWork = defineTool({
    name: "stop_work",
    managerOnly: true,
    description:
      "Stop a worker, e.g. when he changes his mind. Pass worker to stop one; leave it out to stop them all. A stopped worker sends no report.",
    input: z.object({ worker: WorkerName.optional() }),
    async run({ worker }, { botId }) {
      return desk.stopWork(botId, worker);
    },
  });

  return [chatHistory, work, stopWork];
}
