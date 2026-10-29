import { z } from "zod";
import type { EventLog } from "../events/eventLog.ts";
import type { PluginGate } from "../plugins/plugins.ts";
import { defineTool } from "../tools/gateway.ts";
import { pullRequestOf, threadLine } from "./t3.logic.ts";
import type { T3 } from "./t3.ts";

const MESSAGE_CHARS = 2500;

export function t3Tools(deps: { log: EventLog; gate: PluginGate; t3: () => T3 | null }) {
  const { log, gate } = deps;
  const available = gate.available("t3");
  const client = () => {
    const t3 = deps.t3();
    if (!t3) throw new Error("T3 Code isn't set up on this Mac, so you can't use it. Tell Kausthubh.");
    return t3;
  };
  const project = z
    .string()
    .min(1)
    .max(200)
    .describe("A project folder under ~/dev, like kriyan, or an absolute path inside a project");

  const threads = defineTool({
    name: "t3_threads",
    managerOnly: true,
    available,
    description:
      "List coding threads in T3 Code: a project's threads newest first, or with no project the threads you started and are still tracking.",
    input: z.object({ project: project.optional() }),
    async run({ project: p }, { botId, signal }) {
      const refused = await gate.allowed(
        "t3",
        "read",
        botId,
        "t3_threads",
        { title: `Let ${botId} read T3 threads?`, rows: [["Project", p ?? "its own threads"]] },
        signal,
      );
      if (refused) return refused;
      if (!p) {
        const mine = Object.values(log.state().t3Threads).filter((t) => t.botId === botId);
        return mine.length
          ? mine.map((t) => `${threadLine(t)} (${t.project})`).join("\n")
          : "You haven't started any T3 threads.";
      }
      const list = await client().list(p);
      return list.length
        ? list
            .slice(0, 20)
            .map((raw) =>
              threadLine({
                id: raw.threadId,
                title: raw.title,
                status: raw.status,
                waiting: (raw.pendingRequestCount ?? 0) > 0,
                pr: pullRequestOf(raw),
              }),
            )
            .join("\n")
        : `No threads in ${p} yet.`;
    },
  });

  const thread = defineTool({
    name: "t3_thread",
    managerOnly: true,
    available,
    description: "Read one T3 Code thread: its state, pull request and latest messages.",
    input: z.object({
      thread: z.string().min(1).max(100).describe("The thread id"),
      messages: z.number().int().min(1).max(10).optional().describe("How many latest messages (default 3)"),
    }),
    async run({ thread: id, messages }, { botId, signal }) {
      const refused = await gate.allowed(
        "t3",
        "read",
        botId,
        "t3_thread",
        { title: `Let ${botId} read T3 thread ${id}?`, rows: [["Thread", id]] },
        signal,
      );
      if (refused) return refused;
      const result = await client().show(id, messages ?? 3);
      const t = result.thread;
      const head = threadLine({
        id: t.threadId,
        title: t.title,
        status: t.status,
        waiting: (t.pendingRequestCount ?? 0) > 0,
        pr: pullRequestOf(t),
      });
      const where = t.worktreePath ? `\nWorktree ${t.worktreePath} on ${t.branch ?? "?"}` : "";
      const body = result.messages
        .map((m) => `${m.role}: ${m.text.length > MESSAGE_CHARS ? `${m.text.slice(0, MESSAGE_CHARS)}…` : m.text}`)
        .join("\n\n");
      return `${head}\nModel ${t.providerInstanceId ?? "?"}/${t.model ?? "?"}${where}\n\n${body}`;
    },
  });

  const start = defineTool({
    name: "t3_start",
    managerOnly: true,
    available,
    description:
      "Start a coding thread in T3 Code on the Mac. It returns the thread id right away; Chitti tells you with a [T3] message when the thread finishes, waits on Kausthubh, or opens or merges a PR. Write a self-contained brief: the goal in his words, what done looks like as a check, the repo's verify skill, 'open a PR and stop; never merge, deploy or push to main'. Merging goes through t3_merge. Use a worktree for any code change. Keep at most two threads per project running.",
    input: z.object({
      project,
      task: z.string().min(10).max(12000).describe("The brief for the coding agent"),
      worktree: z
        .string()
        .max(100)
        .optional()
        .describe("Base branch for a new git worktree, usually main. Leave out only for read-only questions."),
      branch: z.string().max(100).optional().describe("Name for the new branch"),
      title: z.string().max(80).optional(),
    }),
    async run(input, { botId, signal }) {
      const running = Object.values(log.state().t3Threads).filter(
        (t) => t.project === input.project && t.status === "running",
      );
      if (running.length >= 2)
        return `Two threads are already running in ${input.project}: ${running.map((t) => t.id).join(", ")}. Wait for one to finish.`;
      const refused = await gate.allowed(
        "t3",
        "write",
        botId,
        "t3_start",
        {
          action: "code",
          title: input.title
            ? `Start "${input.title}" in ${input.project}?`
            : `Start a coding thread in ${input.project}?`,
          rows: [],
          preview: input.task,
          about: {
            kind: "code",
            project: input.project,
            thread: null,
            worktree: input.worktree ?? null,
            branch: input.branch ?? null,
          },
          confirm: "Start",
        },
        signal,
      );
      if (refused) return refused;
      const id = await client().start(botId, input);
      return `Started thread ${id} in ${input.project}. You'll get a [T3] message when it finishes, needs him, or opens a PR.`;
    },
  });

  const send = defineTool({
    name: "t3_send",
    managerOnly: true,
    available,
    description:
      "Send a follow-up to a T3 Code thread: answer its question, change the plan, ask for a fix. A busy thread gets it as its next turn. Never use it to tell a thread to merge; use t3_merge.",
    input: z.object({ thread: z.string().min(1).max(100), message: z.string().min(1).max(12000) }),
    async run({ thread: id, message }, { botId, signal }) {
      const known = log.state().t3Threads[id];
      const refused = await gate.allowed(
        "t3",
        "write",
        botId,
        "t3_send",
        {
          action: "code",
          title: `Message "${known?.title ?? id}"?`,
          rows: [],
          preview: message,
          about: {
            kind: "code",
            project: known?.project ?? null,
            thread: known?.title ?? id,
            worktree: null,
            branch: null,
          },
          confirm: "Send",
        },
        signal,
      );
      if (refused) return refused;
      await client().send(botId, id, message);
      return `Sent to ${id}. You'll get a [T3] message when it finishes its turn.`;
    },
  });

  const merge = defineTool({
    name: "t3_merge",
    managerOnly: true,
    available,
    description:
      "Ask a T3 Code thread to merge its pull request, after its checks pass and you've read its summary. This asks Kausthubh first unless he allowed merges.",
    input: z.object({ thread: z.string().min(1).max(100) }),
    async run({ thread: id }, { botId, signal }) {
      const { thread: t } = await client().show(id, 0);
      const pr = pullRequestOf(t);
      if (!pr) return "That thread has no pull request yet.";
      if (pr.state !== "open") return `PR #${pr.number} is already ${pr.state}.`;
      const facts = await client().pullRequest(pr);
      const refused = await gate.allowed(
        "t3",
        "send",
        botId,
        "t3_merge",
        facts
          ? {
              action: "merge",
              title: `Merge PR #${pr.number} into ${facts.base}?`,
              rows: [],
              about: { kind: "pr", pr: facts, thread: t.title },
              confirm: `Merge #${pr.number}`,
            }
          : {
              action: "merge",
              title: `Merge PR #${pr.number}?`,
              rows: [
                ["Thread", t.title],
                ["Pull request", pr.url],
              ],
              confirm: `Merge #${pr.number}`,
            },
        signal,
      );
      if (refused) return refused;
      await client().send(
        botId,
        id,
        `Kausthubh approved merging PR #${pr.number} (${pr.url}). Check that CI is green, merge it with the repo's usual flow, and reply with the merge commit. If CI isn't green, don't merge; say what's failing.`,
      );
      return `Asked ${id} to merge PR #${pr.number}. You'll get a [T3] message when it's merged.`;
    },
  });

  return [threads, thread, start, send, merge];
}
