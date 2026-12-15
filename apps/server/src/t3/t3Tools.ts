import { z } from "zod";
import { CHANGED } from "../cards/execution.ts";
import { looksLikeKey } from "../cto/cto.logic.ts";
import type { EventLog } from "../events/eventLog.ts";
import type { PluginGate } from "../plugins/plugins.ts";
import { defineTool } from "../tools/gateway.ts";
import type { ProjectTurn, projectRouting } from "./projects.ts";
import { pullRequestOf, threadLine, toThread } from "./t3.logic.ts";
import type { T3 } from "./t3.ts";

const MESSAGE_CHARS = 2500;

export function t3Tools(deps: {
  log: EventLog;
  gate: PluginGate;
  t3: () => T3 | null;
  projects?: ReturnType<typeof projectRouting>;
  current?: (botId: string) => ProjectTurn | undefined;
}) {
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

  const threadId = z
    .string()
    .min(1)
    .max(200)
    .regex(/^[^-\s]\S*$/)
    .describe("Exact thread id from t3_threads");
  const threads = defineTool({
    name: "t3_threads",
    managerOnly: true,
    available,
    description:
      "For a voice status report omit project. Read live progress and blockers for your threads across projects. Stale means the current state is unknown. With project, discover its threads and owners before starting or steering.",
    input: z.object({ project: project.optional() }),
    async run({ project: p }, { botId, signal }) {
      return gate.perform(
        "t3",
        "read",
        botId,
        "t3_threads",
        { title: `Let ${botId} read T3 threads?`, rows: [["Project", p ?? "its own threads"]] },
        signal,
        () => ({ project: p }),
        async () => {
          if (!p) return client().overview(botId);
          const turn = deps.current?.(botId);
          const list = await client().list(p);
          turn?.listed.set(client().projectPath(p), new Set(list.map((t) => t.threadId)));
          return list.length
            ? list
                .map((raw) => {
                  const owner = log.state().t3Threads[raw.threadId]?.botId;
                  return `${threadLine(toThread(raw, owner ?? "", p), raw.branch)} · ${owner ? `owner ${owner}` : "untracked"}`;
                })
                .join("\n")
            : `No threads in ${p} yet.`;
        },
      );
    },
  });

  const thread = defineTool({
    name: "t3_thread",
    managerOnly: true,
    available,
    description: "Read one T3 Code thread: its state, pull request and latest messages.",
    input: z.object({
      thread: threadId,
      messages: z.number().int().min(1).max(10).optional().describe("How many latest messages (default 3)"),
    }),
    async run({ thread: id, messages }, { botId, signal }) {
      return gate.perform(
        "t3",
        "read",
        botId,
        "t3_thread",
        { title: `Let ${botId} read T3 thread ${id}?`, rows: [["Thread", id]] },
        signal,
        () => ({ thread: id, messages }),
        async () => {
          const turn = deps.current?.(botId);
          const result = await client().show(id, messages ?? 3);
          turn?.read.add(id);
          const t = result.thread;
          const known = log.state().t3Threads[id];
          const head = threadLine(toThread(t, known?.botId ?? "", known?.project ?? t.worktreePath ?? "untracked"));
          const where = t.worktreePath ? `\nWorktree ${t.worktreePath} on ${t.branch ?? "?"}` : "";
          const body = result.messages
            .map(
              (m) =>
                `${m.role}: ${looksLikeKey(m.text) ? "[private reply hidden]" : m.text.length > MESSAGE_CHARS ? `${m.text.slice(0, MESSAGE_CHARS)}…` : m.text}`,
            )
            .join("\n\n");
          return `${head}\nModel ${t.providerInstanceId ?? "?"}/${t.model ?? "?"}${where}\n\n${body}`;
        },
      );
    },
  });

  const start = defineTool({
    name: "t3_start",
    managerOnly: true,
    available,
    description:
      "Start independent project changes in T3 Code, including requests without a tool name. It returns the thread id right away; Chitti tells you with a [T3] message when the thread finishes, waits on Kausthubh, or opens or merges a PR. Write a self-contained brief: the goal in his words, what done looks like as a check, the repo's verify skill, 'open a PR and stop; never merge, deploy or push to main'. Merging goes through t3_merge. Use a worktree for any code change. Split independent tasks into separate worktrees. Reuse a thread for follow-ups. Keep overlapping edits together.",
    input: z.object({
      project,
      task: z.string().min(10).max(12000).describe("The brief for the coding agent"),
      worktree: z
        .string()
        .max(100)
        .optional()
        .describe(
          "Base branch for a new git worktree, usually main. Required for changes. Read existing threads for questions.",
        ),
      branch: z.string().max(100).optional().describe("Name for the new branch"),
      title: z.string().max(80).optional(),
      model: z
        .literal("astra")
        .optional()
        .describe("Set to astra when he requests GPT-6.3 Astra with high reasoning. Omit for the configured policy."),
    }),
    async run(input, { botId }) {
      if (!available(botId)) return "T3 Code is unavailable for this bot.";
      const turn = deps.current?.(botId);
      if (deps.projects && !turn) return "Confirm the project change with him before starting work.";
      if (turn && deps.projects) {
        if (!input.worktree?.trim()) return "Use a separate worktree for changes.";
        input = { ...input, task: deps.projects.claim(botId, turn, input.project, input.task) };
      }
      const id = await client().start(botId, input);
      if (turn) deps.projects?.remember(botId, input.project, id);
      gate.used("t3", botId, "t3_start");
      return `Started thread ${id} in ${input.project}. You'll get a [T3] message when it finishes, needs him, or opens a PR.`;
    },
  });

  const send = defineTool({
    name: "t3_send",
    managerOnly: true,
    available,
    description:
      "Send a follow-up to a T3 Code thread: answer its question, change the plan, ask for a fix. A busy thread gets it as its next turn. Never use it to tell a thread to merge; use t3_merge.",
    input: z.object({
      thread: threadId,
      project: project
        .optional()
        .describe(
          "Include the project to guard against sending to a different repo. Required for an untracked thread.",
        ),
      message: z.string().min(1).max(12000),
    }),
    async run({ thread: id, project, message }, { botId }) {
      if (!available(botId)) return "T3 Code is unavailable for this bot.";
      const owner = log.state().t3Threads[id]?.botId;
      if (owner && owner !== botId) return `That thread belongs to ${owner}. Ask that bot to send the update.`;
      if (!owner && !project) return "Pass the project and exact id from t3_threads to message an untracked thread.";
      const turn = deps.current?.(botId);
      if (deps.projects && !turn) return "Confirm which project task he wants to change.";
      if (turn && deps.projects) {
        project ??= log.state().t3Threads[id]?.project;
        if (!project) return "Choose a project first.";
        message = deps.projects.claim(botId, turn, project, message, id);
      }
      const queued = await client().send(botId, id, message, project);
      if (turn && project) deps.projects?.remember(botId, project, id);
      gate.used("t3", botId, "t3_send");
      if (queued) return `Queued on ${id} for the next turn. The current turn was not interrupted.`;
      return `Sent to ${id}. You'll get a [T3] message when it finishes its turn.`;
    },
  });

  const merge = defineTool({
    name: "t3_merge",
    managerOnly: true,
    available,
    description:
      "Merge a T3 Code thread’s current pull request after its checks pass. Chitti binds approval to the commit and tells the thread when GitHub confirms the merge.",
    input: z.object({ thread: threadId }),
    async run({ thread: id }, { botId, signal }) {
      const owner = log.state().t3Threads[id]?.botId;
      if (owner && owner !== botId) return `That thread belongs to ${owner}. Ask that bot to request the merge.`;
      const turn = deps.current?.(botId);
      if (
        deps.projects &&
        (!turn?.merge ||
          turn.blocked ||
          !owner ||
          !turn.read.has(id) ||
          !turn.project ||
          !turn.listed.get(client().projectPath(turn.project))?.has(id))
      )
        return "Only request a merge after he asks and you read the matching project thread.";
      const { thread: t } = await client().show(id, 0);
      const pr = pullRequestOf(t);
      if (!pr) return "That thread has no pull request yet.";
      if (pr.state !== "open") return `PR #${pr.number} is already ${pr.state}.`;
      if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(pr.url))
        return "Open the pull request in its host to review and merge it.";
      const facts = await client().pullRequest(pr);
      let checked = false;
      const payload = async () => {
        if (!checked) {
          checked = true;
          return { thread: id, pr, head: facts?.headOid, base: facts?.base, checks: facts?.checks };
        }
        const current = pullRequestOf((await client().show(id, 0)).thread);
        const next = current && (await client().pullRequest(current));
        return { thread: id, pr: current, head: next?.headOid, base: next?.base, checks: next?.checks };
      };
      return gate.perform(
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
        payload,
        async () => {
          if (log.state().t3Threads[id]?.botId !== owner) throw new Error(CHANGED);
          if (!facts?.headOid) return "Chitti couldn't verify the pull request commit. Review and merge it in GitHub.";
          if (facts.checks.failed || facts.checks.pending)
            return "The pull request checks aren't green. Ask again once they pass.";
          if (!(await client().merge(pr.url, facts.headOid))) throw new Error(CHANGED);
          const notified = await client()
            .send(
              botId,
              id,
              `Chitti merged PR #${pr.number} (${pr.url}) at commit ${facts.headOid}. Report the verified merge. Do not deploy, publish or push changes.`,
            )
            .then(
              () => true,
              () => false,
            );
          return notified
            ? `Merged PR #${pr.number}.`
            : `Merged PR #${pr.number}. T3 Code did not accept the follow-up.`;
        },
      );
    },
  });

  return [threads, thread, start, send, merge];
}
