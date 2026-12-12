import { existsSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { botMayUsePlugin, pluginOn, pluginRuleFor } from "@chitti/core/plugins.logic";
import type { PullRequestFacts, RunOrigin, T3Thread } from "@chitti/core/protocol";
import type { EventLog } from "../events/eventLog.ts";
import {
  lastJson,
  pullRequestFacts,
  type RawMessage,
  type RawPullRequestView,
  type RawThread,
  stillActive,
  threadNews,
  toThread,
} from "./t3.logic.ts";

export type T3Options = { bin: string; gh: string; baseDir: string | null; projects: string; model: string | null };

export type T3 = ReturnType<typeof createT3>;

const COMMAND_MS = 60_000;
const GH_MS = 20_000;

export function createT3(
  options: T3Options,
  deps: {
    log: EventLog;
    tell: (botId: string, text: string, origin: RunOrigin) => void;
    report?: (line: string) => void;
    engineeringModel?: () => "opus" | "astra" | "sol" | null;
  },
) {
  const { log } = deps;

  async function run(args: string[], stdin: string | null = null): Promise<unknown> {
    const proc = Bun.spawn(
      [
        options.bin,
        ...args.slice(0, 2),
        "--json",
        ...(options.baseDir ? ["--base-dir", options.baseDir] : []),
        ...args.slice(2),
      ],
      { stdin: stdin === null ? "ignore" : new Blob([stdin]), stdout: "pipe", stderr: "pipe" },
    );
    const timer = setTimeout(() => proc.kill(), COMMAND_MS);
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]).finally(() => clearTimeout(timer));
    try {
      return lastJson(stdout);
    } catch (error) {
      const why =
        (stderr.trim() || stdout.trim())
          .split("\n")
          .find((l) => /error|not found|failed|no such/i.test(l))
          ?.trim() ?? `exit ${code}`;
      throw new Error(code === 0 ? (error as Error).message : `T3 Code failed: ${why}`);
    }
  }

  function projectPath(project: string): string {
    const path = isAbsolute(project) ? project : resolve(join(options.projects, project));
    if (!existsSync(path)) throw new Error(`No project folder at ${path}.`);
    const within = relative(realpathSync(options.projects), realpathSync(path));
    if (!within || within === ".." || within.startsWith(`..${sep}`) || !statSync(path).isDirectory())
      throw new Error("Choose a project folder under the configured projects directory.");
    return path;
  }

  async function show(threadId: string, messages = 3) {
    const result = (await run(["thread", "show", threadId, "--messages", String(messages)])) as {
      thread: RawThread & { projectId: string };
      messages: RawMessage[];
    };
    return result;
  }

  function record(thread: T3Thread) {
    const before = log.state().t3Threads[thread.id];
    if (
      before &&
      before.status === thread.status &&
      before.waiting === thread.waiting &&
      before.pr?.state === thread.pr?.state &&
      before.pr?.url === thread.pr?.url &&
      before.botId === thread.botId
    )
      return before;
    log.append({ type: "t3.thread", thread });
    return before;
  }

  function canTrack(tracked: T3Thread) {
    const state = log.state();
    return (
      state.t3Threads[tracked.id] === tracked &&
      pluginOn(state, "t3") &&
      botMayUsePlugin(state.bots[tracked.botId]?.bot.apps ?? [], "t3") &&
      pluginRuleFor(state, "t3", "read") === "allow"
    );
  }

  async function check(tracked: T3Thread) {
    if (!canTrack(tracked)) return;
    const { thread, messages } = await show(tracked.id, 1);
    if (!canTrack(tracked)) return;
    const next = toThread(thread, tracked.botId, tracked.project);
    const before = record(next);
    const reply = messages.findLast((m) => m.role === "assistant")?.text ?? null;
    const news = threadNews(before, next, reply);
    if (news) deps.tell(tracked.botId, news, { type: "handoff", fromBotId: `t3:${tracked.id}` });
  }

  let polling = false;
  let nextSweep = Date.now() + 60_000;
  async function poll(now?: number) {
    if (polling) return;
    polling = true;
    const liveCallsOnly = now !== undefined && now < nextSweep;
    if (!liveCallsOnly) nextSweep = (now ?? Date.now()) + 60_000;
    try {
      for (const tracked of Object.values(log.state().t3Threads).filter(stillActive)) {
        if (liveCallsOnly && log.state().bots[tracked.botId]?.call?.status !== "live") continue;
        await check(tracked).catch((error) => deps.report?.(`T3 check of ${tracked.id} failed: ${error}`));
      }
    } finally {
      polling = false;
    }
  }

  async function pullRequest(pr: { url: string; number: number }): Promise<PullRequestFacts | null> {
    const proc = Bun.spawn(
      [
        options.gh,
        "pr",
        "view",
        pr.url,
        "--json",
        "title,headRefName,headRefOid,baseRefName,additions,deletions,changedFiles,statusCheckRollup",
      ],
      { stdin: "ignore", stdout: "pipe", stderr: "ignore" },
    );
    const timer = setTimeout(() => proc.kill(), GH_MS);
    try {
      const [stdout, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
      return code === 0 ? pullRequestFacts(pr, JSON.parse(stdout) as RawPullRequestView) : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    available: () => existsSync(options.bin) || !options.bin.includes("/"),
    pullRequest,
    async merge(url: string, head: string) {
      const proc = Bun.spawn([options.gh, "pr", "merge", url, "--match-head-commit", head, "--squash"], {
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
      });
      const timer = setTimeout(() => proc.kill(), GH_MS);
      try {
        return (await proc.exited) === 0;
      } finally {
        clearTimeout(timer);
      }
    },
    poll,
    async list(project: string) {
      return (await run(["thread", "list", "--project", projectPath(project)])) as RawThread[];
    },
    show,
    async start(
      botId: string,
      input: { project: string; task: string; worktree?: string; branch?: string; title?: string },
    ) {
      const owner = log.state().bots[botId]?.createdSeq;
      const path = projectPath(input.project);
      const automatic = options.model === "auto" ? deps.engineeringModel?.() : null;
      if (options.model === "auto" && !automatic)
        throw new Error("Both model subscriptions are unavailable. No thread was started.");
      const model = (
        automatic ? (automatic === "astra" ? "codex/gpt-6.3-astra" : "claudeAgent/claude-opus-5-5") : options.model
      )?.split("/");
      const started = (await run(
        [
          "thread",
          "start",
          ...(input.worktree ? ["--worktree", input.worktree] : []),
          ...(input.branch ? ["--branch", input.branch] : []),
          ...(input.title ? ["--title", input.title] : []),
          ...(model?.length === 2 ? ["--provider", model[0]!, "--model", model[1]!] : []),
          ...(automatic ? ["--option", automatic === "astra" ? "reasoningEffort=high" : "effort=high"] : []),
          path,
          "-",
        ],
        input.task,
      )) as { threadId?: string };
      if (!started.threadId) throw new Error("T3 Code started a thread but didn't say its id.");
      if (owner === undefined || log.state().bots[botId]?.createdSeq !== owner) return started.threadId;
      record({
        id: started.threadId,
        botId,
        title: input.title ?? input.task.split("\n")[0]!.slice(0, 80),
        project: input.project,
        status: "running",
        waiting: false,
        pr: null,
        updatedAt: new Date().toISOString(),
      });
      return started.threadId;
    },
    async title(threadId: string) {
      return (await show(threadId, 0)).thread.title;
    },
    async deliver(threadId: string, message: string) {
      await run(["thread", "send", threadId, "-"], message);
    },
    async send(botId: string, threadId: string, message: string) {
      const owner = log.state().bots[botId]?.createdSeq;
      await run(["thread", "send", threadId, "-"], message);
      const { thread } = await show(threadId, 0);
      if (owner === undefined || log.state().bots[botId]?.createdSeq !== owner) return;
      const known = log.state().t3Threads[threadId];
      record({
        ...toThread(thread, known?.botId ?? botId, known?.project ?? thread.worktreePath ?? ""),
        status: "running",
      });
    },
  };
}
