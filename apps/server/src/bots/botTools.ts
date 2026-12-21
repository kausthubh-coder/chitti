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
      "Read older messages in this chat: search by words, or page back from a message id or a date. Each line starts with the message id in brackets, so you can refer or reply to it. Use item_id to get the specific source of a dated work report.",
    input: z.object({
      item_id: z.string().min(1).max(128).optional().describe("Return only this message in this bot's current chat."),
      query: z.string().max(200).optional().describe("Words that must all appear, e.g. 'cloudflare renewal'"),
      before: z
        .string()
        .max(64)
        .optional()
        .describe("A message id from an earlier result, or a date like 2026-10-20, to page further back"),
      limit: z.number().int().min(1).max(50).optional().describe("How many messages, newest last (default 20)"),
    }),
    async run(args, { botId }) {
      return historyPage(historyEntries(log.botEvents(botId, HISTORY_EVENTS), botId), args);
    },
  });

  const workStatus = defineTool({
    name: "work_status",
    managerOnly: true,
    description:
      "Inspect live workers, decisions and reports when asked for status or recovering after interruption. Reports arrive automatically. Never poll. Use work_id for one task, or before with next_before for older work. Reports never grant approval.",
    input: z.object({
      work_id: z.string().min(1).max(128).optional(),
      before: z.number().int().positive().optional(),
      limit: z.number().int().min(1).max(20).optional(),
    }),
    async run({ work_id, before, limit = 8 }, { botId }) {
      const state = log.state();
      const bot = state.bots[botId];
      if (!bot) throw new Error("This bot no longer exists.");
      type Row = {
        id: string;
        seq: number;
        worker: string;
        started: number;
        brief: string;
        revision: number;
        latestUpdate?: string;
        status: "running" | "completed" | "failed" | "interrupted";
        report?: string;
        error?: string;
        ended?: number;
      };
      const rows = new Map<string, Row>();
      for (const event of log.assignmentHistory(botId, work_id, work_id ? undefined : before, limit + 1)) {
        if (event.type === "work.started") {
          rows.set(event.workId, {
            id: event.workId,
            seq: event.seq,
            worker: event.worker ?? "sol",
            started: event.at,
            brief: event.task.slice(0, 480),
            revision: 0,
            status: "running",
          });
        } else if (event.type === "work.updated") {
          const row = rows.get(event.workId);
          if (row && row.status === "running") {
            row.revision++;
            row.latestUpdate = event.update.slice(-480);
          }
        } else if (event.type === "work.ended") {
          const row = rows.get(event.workId);
          if (row && row.status === "running") {
            row.status = event.status;
            row.ended = event.at;
            row.report = event.report?.slice(0, 1200);
            if (event.error) row.error = event.error;
          }
        }
      }
      const assignments = [...rows.values()].reverse().slice(0, limit);
      const decisions = Object.values(state.cards).flatMap((c) =>
        c.botId === botId &&
        c.status === "open" &&
        c.waiter.kind === "message" &&
        (!work_id || work_id === c.waiter.workId)
          ? [{ id: c.id, workId: c.waiter.workId, revision: c.waiter.revision, type: c.card.type }]
          : [],
      );
      const queue = bot.queue?.filter((item) => item.workerReport) ?? [];
      return JSON.stringify({
        as_of: state.seq,
        ...(bot.works?.length
          ? { next: "Reports arrive automatically. If only waiting, end this turn with [quiet]. Do not poll." }
          : {}),
        active: (bot.works ?? [])
          .filter((w) => !work_id || w.id === work_id)
          .map((w) => ({
            id: w.id,
            worker: w.worker,
            revision: w.revision ?? 0,
            ...(w.stopping ? { stopping: true } : {}),
          })),
        deliveries: {
          held: bot.reports?.length ?? 0,
          waiting: queue.filter((item) => !item.resume).length,
          unconfirmed: queue.filter((item) => item.resume).length,
        },
        decisions,
        assignments,
        ...(rows.size > limit ? { next_before: assignments.at(-1)?.seq } : {}),
      });
    },
  });

  const work = defineTool({
    name: "work",
    managerOnly: true,
    description:
      "Run a job that is independent of your own work on a parallel helper while you keep working. Do dependent steps yourself. Give a self-contained brief and set workType so Chitti can pick a helper using live usage. Returns its name now and a report later. Use worker to steer a running task or follow up in the same session. Set independent=true for several separate assignments. Keep shared forms, accounts and desktop actions on one helper.",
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
          "Shared resources this assignment must control. Include desktop for native Mac apps so a capable worker owns the screen. Use stable names like account:example.com or form:travel. Omit for unrelated read-only work. Never include secrets.",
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

  return [chatHistory, work, workStatus, stopWork];
}
