import { WorkLabel } from "@chitti/core/protocol";
import { z } from "zod";
import type { EventLog } from "../events/eventLog.ts";
import { defineTool } from "../tools/gateway.ts";
import { listStanding } from "./jobList.ts";
import type { WorkRequest } from "./runner.ts";
import { MAX_BOT_HELPERS, MAX_HELPERS, WORKER_NAME } from "./workers.logic.ts";

export type WorkDesk = {
  work(botId: string, request: WorkRequest): Promise<string>;
  stopWork(botId: string, worker?: string): string;
};

const WorkerName = z
  .string()
  .trim()
  .toLowerCase()
  .regex(WORKER_NAME)
  .describe("A helper's name from an earlier work result: for example sol, opus-2 or astra");

export function botTools(log: EventLog, desk: WorkDesk) {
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
      const lists = work_id ? [] : listStanding(state, botId);
      return JSON.stringify({
        as_of: state.seq,
        ...(lists.length ? { lists } : {}),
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
    loaded: true,
    managerOnly: true,
    description: `Run a job on a helper in parallel while you keep working. Do steps that depend on each other yourself. List 5 or more similar items in job_list first. Chitti picks the model. Returns the helper's name now and its report later. Pass helper to change a running job or follow up on it. Two helpers can't share a page they fill in or the Mac's apps: give all of that to one. At most ${MAX_BOT_HELPERS} at once, ${MAX_HELPERS} for all bots.`,
    input: z.object({
      brief: z
        .string()
        .min(3)
        .max(8000)
        .describe(
          "What you'd tell a coworker: what's wanted, what you already know, the full address of any page to fill in, what done looks like, and what needs his approval first",
        ),
      helper: WorkerName.optional().describe("Continue with this helper: its name from an earlier work result"),
      label: WorkLabel.optional().describe("A 2-3 word title Kausthubh can see while the job runs, e.g. Laptop stands"),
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

  return [work, workStatus, stopWork];
}
