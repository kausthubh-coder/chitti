import { WorkLabel } from "@chitti/core/protocol";
import { z } from "zod";
import type { EventLog } from "../events/eventLog.ts";
import { defineTool } from "../tools/gateway.ts";
import { HISTORY_EVENTS, historyEntries, historyPage } from "./history.logic.ts";
import type { WorkRequest } from "./runner.ts";
import { WORK_TYPES, WORKER_KINDS, WORKER_NAME } from "./workers.logic.ts";

export type WorkDesk = {
  work(botId: string, request: WorkRequest): Promise<string>;
  stopWork(botId: string, worker?: string): string;
};

const WorkerName = z
  .string()
  .trim()
  .toLowerCase()
  .regex(WORKER_NAME)
  .describe("A worker's name from an earlier work result: for example sol, opus-2 or astra");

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
    description:
      "Delegate with a self-contained brief. Set workType so Chitti can pick a worker using live usage. Returns its name now and a report later. Use worker to steer a running task or follow up in the same session. Set independent=true for any number of separate assignments. Keep shared forms, accounts and desktop actions on one worker.",
    input: z.object({
      task: z
        .string()
        .min(3)
        .max(8000)
        .describe(
          "A brief like you'd give a coworker: what's wanted, what you already know, what done looks like, and what needs his approval first",
        ),
      workType: z
        .enum(WORK_TYPES)
        .optional()
        .describe(
          "computer for Chrome or Mac apps, execution for bounded steps, design, engineering or judgment for thinking and writing",
        ),
      resources: z
        .array(z.string().trim().min(1).max(120))
        .max(16)
        .optional()
        .describe(
          "Shared resources this assignment must control. Use stable names like account:example.com, form:travel or desktop. Omit for unrelated read-only work. Never include secrets.",
        ),
      independent: z
        .boolean()
        .optional()
        .describe(
          "True for work that can run independently of all current assignments, with no shared edits, accounts or desktop actions",
        ),
      model: z
        .enum(WORKER_KINDS)
        .optional()
        .describe("Optional preference. Omit for automatic routing by workType and usage."),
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
