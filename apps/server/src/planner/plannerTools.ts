import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import type { EventLog } from "../events/eventLog.ts";
import { defineTool } from "../tools/gateway.ts";
import {
  fieldsOf,
  findExisting,
  type KriyanSpace,
  type KriyanTask,
  type PlanItem,
  patchFor,
  spaceFor,
} from "./kriyan.logic.ts";
import type { Kriyan, KriyanAuth } from "./kriyan.ts";

const READS = ["get_today", "get_week", "get_space", "get_task", "list_spaces", "get_inbox"] as const;

const minutes = z.number().int().min(0).max(1439);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const Item = z.object({
  key: z
    .string()
    .min(3)
    .max(120)
    .describe("Stable id you choose and reuse every run, e.g. 'csc230:exercise-15' or 'csc316:class:2026-10-27'"),
  course: z.string().describe("Course with section, e.g. 'CSC 230-002'"),
  kind: z.enum(["assignment", "exam", "class"]),
  title: z.string().min(1).max(200),
  date: day.describe("The day it sits on in his planner"),
  time: minutes.optional().describe("Start time in minutes after midnight (13:30 is 810)"),
  length: z.number().int().min(1).max(1440).optional(),
  deadline: day.optional().describe("Due day, when it differs from the planned day"),
  note: z.string().max(4000).optional(),
  reminders: z
    .array(
      z.union([
        z.object({ kind: z.literal("before"), minutes: z.number().int().min(0) }),
        z.object({ kind: z.literal("day"), offset: z.number().int().max(0), time: minutes }),
      ]),
    )
    .optional(),
  taskId: z.string().optional().describe("An existing kriyan task this item is, when you matched it yourself"),
});

type Links = Record<string, string>;

export function plannerTools(deps: {
  kriyan: Kriyan;
  auth: KriyanAuth | null;
  openSignIn: ((url: string, botId: string) => Promise<void>) | null;
  callbackBase: string;
  log: EventLog;
  linksFile: string;
  newId: () => string;
}) {
  const { kriyan } = deps;
  const readLinks = (): Links => (existsSync(deps.linksFile) ? JSON.parse(readFileSync(deps.linksFile, "utf8")) : {});
  const saveLinks = (links: Links) => writeFileSync(deps.linksFile, `${JSON.stringify(links, null, 2)}\n`);
  const agent = (botId: string) => `Chitti ${botId}`;
  const record = (botId: string, tool: string, outcome: "allowed" | "failed") =>
    deps.log.append({
      type: "tool.used",
      use: { id: deps.newId(), botId, app: "kriyan", tool, outcome, at: Date.now() },
    });

  async function taskById(taskId: string): Promise<KriyanTask | null> {
    try {
      return await kriyan.call<KriyanTask>("get_task", { taskId });
    } catch {
      return null;
    }
  }

  const read = defineTool({
    name: "planner_read",
    description:
      "Read Kausthubh's kriyan planner: get_today {date?}, get_week {start?}, list_spaces {}, get_space {spaceId}, get_task {taskId}, get_inbox {}. Dates look like 2026-10-26; times are minutes after midnight.",
    input: z.object({ op: z.enum(READS), input: z.record(z.string(), z.unknown()).default({}) }),
    async run({ op, input }) {
      const text = JSON.stringify(await kriyan.call(op, input));
      return text.length > 15_000 ? `${text.slice(0, 15_000)}…(cut)` : text;
    },
  });

  const sync = defineTool({
    name: "planner_sync",
    description:
      "Put school items into his kriyan planner without duplicates: each item is added, updated where something changed, or left alone. Items are matched by your key from earlier runs, then by your taskId, then by the same class slot or the same title in the course's space. Never deletes and never ticks anything off.",
    input: z.object({ items: z.array(Item).min(1).max(150) }),
    async run({ items }, { botId }) {
      const spaces = await kriyan.call<KriyanSpace[]>("list_spaces");
      const openBySpace = new Map<string, KriyanTask[]>();
      const openIn = async (spaceId: string) => {
        let open = openBySpace.get(spaceId);
        if (!open) {
          const view = await kriyan.call<{ next: KriyanTask[]; later: KriyanTask[] }>("get_space", { spaceId });
          open = [...view.next, ...view.later];
          openBySpace.set(spaceId, open);
        }
        return open;
      };
      const links = readLinks();
      const lines: string[] = [];
      const counts = { added: 0, updated: 0, unchanged: 0, skipped: 0 };
      for (const item of items as PlanItem[]) {
        const space = spaceFor(spaces, item.course);
        if (!space) {
          counts.skipped++;
          lines.push(`skipped ${item.key}: no kriyan space for ${item.course}`);
          continue;
        }
        const open = await openIn(space._id);
        const linked = links[item.key] ? await taskById(links[item.key]!) : null;
        if (linked?.done) {
          counts.unchanged++;
          continue;
        }
        const picked = linked ?? (item.taskId ? await taskById(item.taskId) : null);
        const chosen = picked?.done ? null : picked;
        const existing = chosen ?? findExisting(item, open);
        if (existing) {
          const full = chosen ?? (await taskById(existing._id)) ?? existing;
          const patch = patchFor(item, space._id, full);
          if (Object.keys(patch).length) {
            await kriyan.call("update_task", { taskId: existing._id, ...patch, agent: agent(botId) });
            counts.updated++;
            lines.push(`updated ${item.key} (${Object.keys(patch).join(", ")}): ${item.title}`);
          } else {
            counts.unchanged++;
          }
          links[item.key] = existing._id;
          continue;
        }
        const added = await kriyan.call<{ taskId: string; task: KriyanTask }>("add_task", {
          ...fieldsOf(item, space._id),
          agent: agent(botId),
        });
        open.push(added.task);
        links[item.key] = added.taskId;
        counts.added++;
        lines.push(`added ${item.key}: ${item.title}`);
      }
      saveLinks(links);
      record(botId, `planner_sync ${items.length}`, "allowed");
      return [
        `${counts.added} added, ${counts.updated} updated, ${counts.unchanged} unchanged${counts.skipped ? `, ${counts.skipped} skipped` : ""}.`,
        ...lines,
      ].join("\n");
    },
  });

  const done = defineTool({
    name: "planner_done",
    description:
      "Tick one school item off in kriyan, only after you saw a live submission receipt (Moodle 'Submitted for grading', a WebAssign score, a Gradescope or Jenkins result). Quote the receipt.",
    input: z.object({
      key: z.string().describe("The key you used in planner_sync"),
      receipt: z
        .string()
        .min(12)
        .max(300)
        .describe("What the live page showed, with time, e.g. 'Moodle: Submitted for grading, Oct 26 10:14 PM'"),
    }),
    async run({ key, receipt }, { botId }) {
      const taskId = readLinks()[key];
      if (!taskId) return `No kriyan task is linked to ${key}; sync it first.`;
      const task = await taskById(taskId);
      if (!task || task.done) return `${key} is already done or gone in kriyan.`;
      await kriyan.call("update_task", {
        taskId,
        note: `${task.note ? `${task.note}\n\n` : ""}Done: ${receipt}`,
        agent: agent(botId),
      });
      await kriyan.call("complete_task", { taskId, date: task.date, agent: agent(botId) });
      record(botId, `planner_done ${key}`, "allowed");
      return `Ticked off ${task.title}.`;
    },
  });

  const remove = defineTool({
    name: "planner_remove",
    description:
      "Delete one entry from his kriyan planner when a live school source shows it's wrong: a cancelled class, a duplicate, work that no longer exists. Kriyan keeps deleted entries restorable for 30 days. Quote the source.",
    input: z.object({
      taskId: z.string(),
      reason: z
        .string()
        .min(12)
        .max(300)
        .describe("What the live source shows, e.g. 'CSC 316 Section 002 calendar: no class Nov 23 (Thanksgiving)'"),
    }),
    async run({ taskId, reason }, { botId }) {
      const task = await taskById(taskId);
      if (!task) return "No such kriyan entry.";
      await kriyan.call("delete_task", { taskId, agent: agent(botId) });
      const links = readLinks();
      saveLinks(Object.fromEntries(Object.entries(links).filter(([, id]) => id !== taskId)));
      record(botId, `planner_remove ${task.title}`, "allowed");
      return `Deleted "${task.title}" (${task.date ?? "no date"}): ${reason}. He can restore it in kriyan for 30 days.`;
    },
  });

  const connect = defineTool({
    name: "planner_connect",
    description:
      "Connect Chitti to his kriyan planner. Use it when a planner tool says Chitti isn't connected. Opens kriyan's sign-in in Chitti's Chrome and tells you how to finish it.",
    input: z.object({}),
    async run(_, ctx) {
      if (!deps.auth || !deps.openSignIn) return "Kriyan isn't set up on this Chitti.";
      if (await deps.auth.token()) return "Already connected to kriyan.";
      const url = await deps.auth.connectUrl(`${deps.callbackBase}/api/kriyan/callback`);
      await deps.openSignIn(url, ctx.botId);
      return [
        `Sign-in address (valid 30 minutes): ${url}`,
        "Opened kriyan's sign-in in a new tab in Chitti's Chrome. Finish it with your chitti_chrome tools, one page at a time:",
        "- Kriyan's sign-in page: choose Continue with Google. His kriyan account is kausthubh2007@gmail.com.",
        "- Google: if it lists kausthubh2007@gmail.com, pick it. On the email page type kausthubh2007@gmail.com yourself; on the password page call sign_in with site 'accounts.google.com'.",
        "- Google 'Verifying it's you' asking for a passkey: don't wait on the passkey, it times out on the Mac within a minute. Click 'Try another way', then choose 'Tap Yes on your phone or tablet' (a Google prompt on his phone). If Google offers no phone option, choose the passkey again and post the card right away.",
        "- Then call need_you with where 'tab', site 'accounts.google.com', until_left 'accounts.google.com', link {label:'Open in your browser', url:<the sign-in address above>} (he's already signed in to Google there, so he can finish it on his own phone or laptop instead), and a reason that says exactly what to tap, like: 'Kriyan sign-in: Google sent a prompt to your phone. Tap Yes on it.' (or for a passkey: 'Tap Take over, then use your passkey within a minute'). Wait for it to return before touching Chrome. If it says the page went back to sign-in, follow what it says.",
        "- Kriyan's consent page asking to let Chitti use his kriyan account: click Allow (he asked you to finish the consent).",
        "- Done when the tab shows 'Kriyan is connected'. Then call planner_read with list_spaces to confirm, and close that tab.",
      ].join("\n");
    },
  });

  return [read, sync, done, remove, connect];
}
