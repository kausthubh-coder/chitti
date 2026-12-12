import { existsSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { botMayUsePlugin, pluginOn, pluginRuleFor } from "@chitti/core/plugins.logic";
import type { PullRequestFacts, RunOrigin, T3Thread } from "@chitti/core/protocol";
import type { EventLog } from "../events/eventLog.ts";
import {
  currentReply,
  lastJson,
  pullRequestFacts,
  type RawPullRequestView,
  rawThread,
  stillActive,
  threadLine,
  threadNews,
  threadView,
  toThread,
} from "./t3.logic.ts";

export type T3Options = { bin: string; gh: string; baseDir: string | null; projects: string; model: string | null };

export type T3 = ReturnType<typeof createT3>;

const COMMAND_MS = 60_000;
const GH_MS = 20_000;
const STATUS_MS = 5_000;

async function readThreads<T>(threads: T3Thread[], read: (thread: T3Thread) => Promise<T>) {
  const results: T[] = [];
  const jobs = threads.entries();
  async function worker() {
    for (const [index, thread] of jobs) results[index] = await read(thread);
  }
  await Promise.all(Array.from({ length: Math.min(threads.length, 4) }, worker));
  return results;
}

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
  const sending = new Set<string>();
  const expectedRun = new WeakMap<T3Thread, string>();
  const readFailures = new WeakMap<T3Thread, number>();

  function enabled(botId: string) {
    const state = log.state();
    return pluginOn(state, "t3") && botMayUsePlugin(state.bots[botId]?.bot.apps ?? [], "t3");
  }

  async function run(args: string[], stdin: string | null = null, timeout = COMMAND_MS): Promise<unknown> {
    const proc = Bun.spawn(
      [
        options.bin,
        ...args.slice(0, 2),
        "--json",
        ...(options.baseDir ? ["--base-dir", options.baseDir] : []),
        ...args.slice(2),
      ],
      { stdin: stdin === null ? "ignore" : new Blob([stdin]), stdout: "pipe", stderr: "ignore" },
    );
    const timer = setTimeout(() => proc.kill(), timeout);
    const [stdout, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]).finally(() =>
      clearTimeout(timer),
    );
    const retry = stdin === null ? "" : " Check the thread list before retrying.";
    if (code !== 0) throw new Error(`T3 ${args[1]} failed (exit ${code}).${retry}`);
    try {
      return lastJson(stdout);
    } catch {
      throw new Error(`T3 ${args[1]} returned no valid JSON.${retry}`);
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

  async function show(threadId: string, messages = 3, timeout = COMMAND_MS) {
    const result = threadView.safeParse(
      await run(["thread", "show", threadId, "--messages", String(messages)], null, timeout),
    );
    if (!result.success || result.data.thread.threadId !== threadId)
      throw new Error("T3 did not return the requested thread.");
    return result.data;
  }

  async function list(project: string) {
    return rawThread.array().parse(await run(["thread", "list", "--project", projectPath(project)]));
  }

  async function progress(tracked: T3Thread) {
    const { thread, messages } = await show(tracked.id, 1, STATUS_MS);
    if (thread.status === "idle" && stillActive(tracked)) throw new Error("T3 has no turn to report yet.");
    const expected = expectedRun.get(tracked);
    if (
      expected &&
      thread.latestRunId !== undefined &&
      thread.latestRunId !== expected &&
      thread.activeRunId !== expected &&
      Date.parse(thread.updatedAt) <= Date.parse(tracked.updatedAt)
    )
      throw new Error("T3 is still showing an older turn.");
    return {
      thread: toThread(thread, tracked.botId, tracked.project),
      branch: thread.branch,
      reply: currentReply({ thread, messages }),
    };
  }

  async function overview(botId: string) {
    const owner = log.state().bots[botId]?.createdSeq;
    const rule = pluginRuleFor(log.state(), "t3", "read");
    const mine = Object.values(log.state().t3Threads)
      .filter((t) => t.botId === botId)
      .sort((a, b) => Number(stillActive(b)) - Number(stillActive(a)) || b.updatedAt.localeCompare(a.updatedAt));
    const lines = await readThreads(mine, async (tracked) => {
      const current = pluginRuleFor(log.state(), "t3", "read");
      if (
        !enabled(botId) ||
        log.state().bots[botId]?.createdSeq !== owner ||
        (current !== "allow" && !(rule === "ask" && current === "ask"))
      )
        return "";
      try {
        const { thread, branch, reply } = await progress(tracked);
        return `${threadLine(thread, branch)}${reply ? ` — ${reply.replace(/\s+/g, " ").slice(0, 320)}` : ""}`;
      } catch {
        return `- ${tracked.project} · ${tracked.id} "${tracked.title}": stale, could not confirm this turn. Last known status ${tracked.status} at ${tracked.updatedAt}.`;
      }
    });
    return lines.join("\n") || "You haven't started any T3 threads.";
  }

  function record(thread: T3Thread, runId?: string) {
    const before = log.state().t3Threads[thread.id];
    if (
      !runId &&
      before &&
      before.title === thread.title &&
      before.updatedAt === thread.updatedAt &&
      before.status === thread.status &&
      before.waiting === thread.waiting &&
      before.pr?.state === thread.pr?.state &&
      before.pr?.url === thread.pr?.url &&
      before.botId === thread.botId
    )
      return before;
    log.append({ type: "t3.thread", thread });
    if (runId) expectedRun.set(thread, runId);
    return before;
  }

  function canTrack(tracked: T3Thread) {
    const state = log.state();
    return (
      state.t3Threads[tracked.id] === tracked &&
      enabled(tracked.botId) &&
      pluginRuleFor(state, "t3", "read") === "allow"
    );
  }

  async function check(tracked: T3Thread) {
    if (!canTrack(tracked) || sending.has(tracked.id)) return;
    const result = await progress(tracked).catch((error) => {
      deps.report?.(`T3 check of ${tracked.id} failed: ${error}`);
      return null;
    });
    if (!canTrack(tracked) || sending.has(tracked.id)) return;
    const origin = { type: "handoff", fromBotId: `t3:${tracked.id}` } as const;
    if (!result) {
      const misses = (readFailures.get(tracked) ?? 0) + 1;
      readFailures.set(tracked, misses);
      if (misses === 2)
        deps.tell(
          tracked.botId,
          `[T3] Status is stale for "${tracked.title}" (${tracked.id}) in ${tracked.project}. I couldn't confirm the current turn. I'll keep checking.`,
          origin,
        );
      return;
    }
    readFailures.delete(tracked);
    const before = record(result.thread);
    const news = threadNews(before, result.thread, result.reply);
    if (news) deps.tell(tracked.botId, news, origin);
  }

  let polling = false;
  let nextSweep = Date.now() + 60_000;
  async function poll(now?: number) {
    if (polling) return;
    polling = true;
    const liveCallsOnly = now !== undefined && now < nextSweep;
    if (!liveCallsOnly) nextSweep = (now ?? Date.now()) + 60_000;
    try {
      await readThreads(Object.values(log.state().t3Threads).filter(stillActive), async (tracked) => {
        if (liveCallsOnly && log.state().bots[tracked.botId]?.call?.status !== "live") return;
        await check(tracked).catch((error) => deps.report?.(`T3 check of ${tracked.id} failed: ${error}`));
      });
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
    list,
    overview,
    show,
    async start(
      botId: string,
      input: { project: string; task: string; worktree?: string; branch?: string; title?: string; model?: "astra" },
    ) {
      const owner = log.state().bots[botId]?.createdSeq;
      if (!enabled(botId)) throw new Error("T3 Code is unavailable for this bot.");
      const path = projectPath(input.project);
      const automatic = options.model === "auto" ? deps.engineeringModel?.() : null;
      if (options.model === "auto" && !automatic)
        throw new Error("Both model subscriptions are unavailable. No thread was started.");
      const astra = input.model === "astra" || automatic === "astra" || options.model === "codex/gpt-6.3-astra";
      const model = (astra ? "codex/gpt-6.3-astra" : automatic ? "claudeAgent/claude-opus-5-5" : options.model)?.split(
        "/",
      );
      const started = (await run(
        [
          "thread",
          "start",
          ...(input.worktree ? ["--worktree", input.worktree] : []),
          ...(input.branch ? ["--branch", input.branch] : []),
          ...(input.title ? ["--title", input.title] : []),
          ...(model?.length === 2 ? ["--provider", model[0]!, "--model", model[1]!] : []),
          ...(astra || automatic ? ["--option", astra ? "reasoningEffort=high" : "effort=high"] : []),
          path,
          "-",
        ],
        input.task,
      )) as { threadId?: string };
      if (!started?.threadId || typeof started.threadId !== "string" || log.state().t3Threads[started.threadId])
        throw new Error("T3 did not return a new thread id. Check the project before retrying.");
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
    async send(botId: string, threadId: string, message: string, project?: string) {
      const owner = log.state().bots[botId]?.createdSeq;
      let known = log.state().t3Threads[threadId];
      if (known && known.botId !== botId) throw new Error("Another bot owns this thread.");
      if (known && project && realpathSync(projectPath(project)) !== realpathSync(projectPath(known.project)))
        throw new Error("Project mismatch. Check the thread id with t3_threads.");
      if (sending.has(threadId)) throw new Error("Another message to this thread is in progress.");
      sending.add(threadId);
      try {
        if (!known && project) {
          if (!enabled(botId) || pluginRuleFor(log.state(), "t3", "read") !== "allow")
            throw new Error("Read access is required to verify an untracked thread.");
          const match = (await list(project)).find((t) => t.threadId === threadId);
          if (!match || log.state().t3Threads[threadId] || pluginRuleFor(log.state(), "t3", "read") !== "allow")
            throw new Error("Could not verify this thread in the project. Check t3_threads.");
          known = toThread(match, botId, project);
        }
        if (!enabled(botId) || owner === undefined || log.state().bots[botId]?.createdSeq !== owner)
          throw new Error("T3 Code is unavailable for this bot.");
        const sent = (await run(["thread", "send", threadId, "-"], message)) as {
          threadId: string;
          delivery?: string;
          runId?: string;
        };
        if (sent?.threadId !== threadId)
          throw new Error("T3 did not confirm delivery. Check the thread before retrying.");
        const queued = sent.delivery === "queued";
        if (log.state().bots[botId]?.createdSeq !== owner || !enabled(botId)) return queued;
        const view =
          pluginRuleFor(log.state(), "t3", "read") === "allow"
            ? await show(threadId, 0, STATUS_MS).catch(() => null)
            : null;
        if (log.state().bots[botId]?.createdSeq !== owner || !enabled(botId)) return queued;
        if (view && pluginRuleFor(log.state(), "t3", "read") === "allow")
          known = toThread(view.thread, botId, known?.project ?? view.thread.worktreePath ?? "");
        if (known)
          record(
            {
              ...known,
              status: queued ? "queued" : "running",
              waiting: false,
              updatedAt: new Date().toISOString(),
            },
            sent.runId,
          );
        return queued;
      } finally {
        sending.delete(threadId);
      }
    },
  };
}
