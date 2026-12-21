import { z } from "zod";
import { CHANGED } from "../cards/execution.ts";
import { looksLikeKey } from "../cto/cto.logic.ts";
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
  const threadId = z
    .string()
    .min(1)
    .max(200)
    .regex(/^[^-\s]\S*$/)
    .describe("Exact thread id, as t3_start or t3_threads gave it");

  const threads = defineTool({
    name: "t3_threads",
    managerOnly: true,
    available,
    description:
      "List the T3 Code threads you started: project, status, PR and the latest line from each. Running threads report back by themselves; you don't need to check on them.",
    input: z.object({}),
    async run(_, { botId, signal }) {
      return gate.perform(
        "t3",
        "read",
        botId,
        "t3_threads",
        { title: `Let ${botId} read its T3 threads?`, rows: [] },
        signal,
        () => ({}),
        async () => {
          const mine = Object.values(log.state().t3Threads)
            .filter((t) => t.botId === botId)
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
          return mine.length ? mine.map(threadLine).join("\n") : "You haven't started any T3 threads.";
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
          const { thread: t, messages: said } = await client().show(id, messages ?? 3);
          const pr = pullRequestOf(t);
          const head = [
            `"${looksLikeKey(t.title) ? "[private title hidden]" : t.title}" (${t.threadId}): ${t.status}`,
            pr ? `PR #${pr.number} ${pr.state} ${pr.url}` : null,
            t.worktreePath ? `worktree ${t.worktreePath} on ${t.branch ?? "?"}` : null,
            `model ${t.providerInstanceId ?? "?"}/${t.model ?? "?"}`,
          ]
            .filter(Boolean)
            .join("\n");
          const body = said
            .map(
              (m) =>
                `${m.role}: ${looksLikeKey(m.text) ? "[private message hidden]" : m.text.length > MESSAGE_CHARS ? `${m.text.slice(0, MESSAGE_CHARS)}…` : m.text}`,
            )
            .join("\n\n");
          return `${head}\n\n${body}`;
        },
      );
    },
  });

  const start = defineTool({
    name: "t3_start",
    managerOnly: true,
    available,
    description:
      "Hand coding work in one of his projects to a T3 Code thread on the Mac. It returns the thread id at once; the thread's result arrives later in this chat as a [T3] message, and he sees a card he can open in T3. Write a self-contained brief: the goal in his words, what done looks like as a check, and the limits (for a code change: 'open a PR and stop; never merge, deploy or push to main'). Use a worktree for any code change.",
    input: z.object({
      project: z
        .string()
        .min(1)
        .max(200)
        .describe(
          "The project's folder name, like kriyan. Chitti finds it in his projects folder and says if it isn't there; don't search the disk for it.",
        ),
      title: z.string().min(3).max(80).describe("Short title he will see on the card"),
      brief: z.string().min(10).max(12000).describe("The self-contained brief for the coding agent"),
      worktree: z
        .string()
        .max(100)
        .optional()
        .describe("Base branch for a new git worktree, usually main. Omit to work in the project folder itself."),
      branch: z.string().max(100).optional().describe("Name for the new branch"),
      model: z
        .literal("astra")
        .optional()
        .describe("Set only when he asks for GPT-6.3 Astra. Otherwise Chitti picks Opus or Astra by usage."),
    }),
    async run(input, { botId }) {
      if (!available(botId)) return "T3 Code is unavailable for this bot.";
      const { threadId, model } = await client().start(botId, input);
      gate.used("t3", botId, "t3_start");
      return `Started T3 thread ${threadId} in ${input.project}${model ? ` on ${model}` : ""}. Its result will arrive in this chat as a [T3] message; there's nothing to check until then.`;
    },
  });

  const send = defineTool({
    name: "t3_send",
    managerOnly: true,
    available,
    description:
      "Send a follow-up to a T3 Code thread you started: a correction, an answer to its question, a fix. A busy thread gets it as its next turn. The result arrives in this chat as a [T3] message. Never use it to tell a thread to merge; use t3_merge.",
    input: z.object({ thread: threadId, message: z.string().min(1).max(12000) }),
    async run({ thread: id, message }, { botId }) {
      if (!available(botId)) return "T3 Code is unavailable for this bot.";
      const { queued } = await client().send(botId, id, message);
      gate.used("t3", botId, "t3_send");
      return queued
        ? `Queued on ${id}; it runs after the current turn. The result will arrive as a [T3] message.`
        : `Sent to ${id}. The result will arrive as a [T3] message.`;
    },
  });

  const merge = defineTool({
    name: "t3_merge",
    managerOnly: true,
    available,
    description:
      "Merge a T3 Code thread's current pull request after its checks pass, when he asks. Chitti shows him an approval card bound to the commit and tells the thread when GitHub confirms the merge.",
    input: z.object({ thread: threadId }),
    async run({ thread: id }, { botId, signal }) {
      const owner = log.state().t3Threads[id]?.botId;
      if (owner !== botId) return owner ? `That thread belongs to ${owner}.` : "Chitti didn't start that thread.";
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
