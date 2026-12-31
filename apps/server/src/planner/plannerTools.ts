import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import type { EventLog } from "../events/eventLog.ts";
import { defineTool, type ToolContext } from "../tools/gateway.ts";
import {
  classChangePlan,
  fieldsOf,
  findExisting,
  type KriyanSpace,
  type KriyanTask,
  type PlanItem,
  patchFor,
  spaceFor,
} from "./kriyan.logic.ts";
import { type Kriyan, type KriyanAuth, KriyanError, SIGNED_OUT } from "./kriyan.ts";

const READS = ["get_today", "get_week", "get_space", "get_task", "list_spaces", "get_inbox"] as const;

const GONE = /that task (doesn't exist|is deleted)/i;

const minutes = z.number().int().min(0).max(1439);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const Item = z.object({
  key: z
    .string()
    .min(3)
    .max(120)
    .describe("Stable id you choose and reuse every run, e.g. 'csc230:exercise-15' or 'csc316:exam2'"),
  course: z.string().describe("Course with section, e.g. 'CSC 230-002'"),
  kind: z
    .enum(["assignment", "exam"])
    .describe("Class meetings aren't synced: they are repeating series, changed with planner_class_change"),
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
  openSignIn: ((url: string, ctx: ToolContext) => Promise<void>) | null;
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
    } catch (error) {
      if (error instanceof KriyanError && GONE.test(error.message)) return null;
      throw error;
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
      "Put school items into his kriyan planner without duplicates: each item is added, updated where something changed, or left alone. Items are matched by your key from earlier runs, then by your taskId, then by the same time slot (exams) or the same title in the course's space. Assignments and exams only: class meetings are repeating series already in his planner. What he deleted in kriyan stays deleted. Never deletes and never ticks anything off.",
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
        if (!existing && links[item.key] && !linked) {
          counts.skipped++;
          lines.push(`skipped ${item.key}: he deleted it in kriyan. Add it again only if he asks, with a new key`);
          continue;
        }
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
        saveLinks(links);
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
      "Delete one entry from his kriyan planner when a live school source shows it's wrong: a duplicate, work that no longer exists. Not for class meetings: a repeating class is changed with planner_class_change. Kriyan keeps deleted entries restorable for 30 days. Quote the source.",
    input: z.object({
      taskId: z.string(),
      reason: z
        .string()
        .min(12)
        .max(300)
        .describe("What the live source shows, e.g. 'Moodle: Exercise 16 was removed from the course'"),
    }),
    async run({ taskId, reason }, { botId }) {
      const task = await taskById(taskId);
      if (!task) return "No such kriyan entry.";
      if (task.repeat && task.event)
        return `"${task.title}" is a repeating class; deleting it would remove every meeting. Use planner_class_change for a cancelled or moved meeting.`;
      await kriyan.call("delete_task", { taskId, agent: agent(botId) });
      const links = readLinks();
      saveLinks(Object.fromEntries(Object.entries(links).filter(([, id]) => id !== taskId)));
      record(botId, `planner_remove ${task.title}`, "allowed");
      return `Deleted "${task.title}" (${task.date ?? "no date"}): ${reason}. He can restore it in kriyan for 30 days.`;
    },
  });

  const classChange = defineTool({
    name: "planner_class_change",
    description:
      "Apply a change MyPack or the course calendar shows to one of his repeating class series (find the series' taskId with planner_read get_space). cancelled: skips that one meeting. moved: that one meeting has another time, length or room; the series skips it and a single event holds the change. permanent: changes the series itself from now on. Kriyan changes only a series' next meeting, so a cancelled or moved meeting further out waits until it is next. Never creates a second series. Quote the source.",
    input: z.object({
      taskId: z.string().describe("The class series, e.g. the 'CSC 316 class' repeating event in his CSC 316 space"),
      date: day.describe("The meeting the source talks about"),
      change: z.enum(["cancelled", "moved", "permanent"]),
      time: minutes.optional().describe("New start time, minutes after midnight"),
      length: z.number().int().min(1).max(1440).optional(),
      note: z
        .string()
        .max(4000)
        .optional()
        .describe("New note, same three lines as the series: Building, Room, Section"),
      reason: z
        .string()
        .min(12)
        .max(300)
        .describe("What the live source shows, e.g. 'MyPack: CSC 316-002 Nov 10 moved to EB2 1229'"),
    }),
    async run({ taskId, date, change, time, length, note, reason }, { botId }) {
      const series = await taskById(taskId);
      if (!series) return "No such kriyan entry.";
      const plan = classChangePlan(series, date, { kind: change, time, length, note });
      if (plan.outcome !== "apply") return plan.message;
      const lines: string[] = [];
      if (Object.keys(plan.seriesPatch).length) {
        await kriyan.call("update_task", { taskId, ...plan.seriesPatch, agent: agent(botId) });
        lines.push(`Changed the "${series.title}" series (${Object.keys(plan.seriesPatch).join(", ")}).`);
      }
      if (plan.skip) {
        await kriyan.call("skip_occurrence", { taskId, date, agent: agent(botId) });
        lines.push(`Skipped "${series.title}" on ${date}.`);
      }
      if (plan.oneOff) {
        const links = readLinks();
        const linkKey = `class-change:${taskId}:${date}`;
        const linked = links[linkKey] ? await taskById(links[linkKey]!) : null;
        if (linked) {
          const patch = Object.fromEntries(
            Object.entries(plan.oneOff).filter(
              ([k, v]) => JSON.stringify(v ?? null) !== JSON.stringify((linked as Record<string, unknown>)[k] ?? null),
            ),
          );
          if (Object.keys(patch).length) {
            await kriyan.call("update_task", { taskId: linked._id, ...patch, agent: agent(botId) });
            lines.push(`Updated the single "${series.title}" meeting on ${date}.`);
          }
        } else if (links[linkKey]) {
          lines.push(`He deleted the single "${series.title}" meeting on ${date} in kriyan, so it stays deleted.`);
        } else {
          const added = await kriyan.call<{ taskId: string }>("add_task", { ...plan.oneOff, agent: agent(botId) });
          links[linkKey] = added.taskId;
          saveLinks(links);
          lines.push(`Added a single "${series.title}" meeting on ${date} with the change.`);
        }
      }
      record(botId, `planner_class_change ${change} ${series.title} ${date}`, "allowed");
      return lines.length ? `${lines.join(" ")} Source: ${reason}` : "Nothing to change.";
    },
  });

  const connect = defineTool({
    name: "planner_connect",
    description:
      "Connect Chitti to his kriyan planner. Use it when a planner tool says Chitti isn't connected or was signed out. Opens kriyan's sign-in in Chitti's Chrome and tells you how to finish it.",
    input: z.object({}),
    async run(_, ctx) {
      if (!deps.auth || !deps.openSignIn) return "Kriyan isn't set up on this Chitti.";
      const token = await deps.auth.token().catch((error: Error) => {
        if (error.message === SIGNED_OUT) return null;
        throw error;
      });
      if (token) return "Already connected to kriyan.";
      const url = await deps.auth.connectUrl(`${deps.callbackBase}/api/kriyan/callback`);
      await deps.openSignIn(url, ctx);
      return [
        `Sign-in address (valid 30 minutes): ${url}`,
        "Opened kriyan's sign-in in a new tab in Chitti's Chrome. Finish it with your browser tool, one page at a time:",
        "- Kriyan's sign-in page: choose Continue with Google. His kriyan account is kausthubh2007@gmail.com.",
        "- Google: if it lists kausthubh2007@gmail.com, pick it. On the email page type kausthubh2007@gmail.com yourself; on the password page call sign_in with site 'accounts.google.com'.",
        "- Google 'Verifying it's you' asking for a passkey: don't wait on the passkey, it times out on the Mac within a minute. Click 'Try another way', then choose 'Tap Yes on your phone or tablet' (a Google prompt on his phone). If Google offers no phone option, choose the passkey again and post the card right away.",
        "- Then call need_you with where 'tab', site 'accounts.google.com', until_left 'accounts.google.com', link {label:'Open in your browser', url:<the sign-in address above>} (he's already signed in to Google there, so he can finish it on his own phone or laptop instead), and a reason that says exactly what to tap, like: 'Kriyan sign-in: Google sent a prompt to your phone. Tap Yes on it.' (or for a passkey: 'Tap Take over, then use your passkey within a minute'). Wait for it to return before touching Chrome. If it says the page went back to sign-in, follow what it says.",
        "- Kriyan's consent page asking to let Chitti use his kriyan account: click Allow (he asked you to finish the consent).",
        "- Done when the tab shows 'Kriyan is connected'. Then call planner_read with list_spaces to confirm, and close that tab.",
      ].join("\n");
    },
  });

  return [read, sync, done, remove, classChange, connect];
}
