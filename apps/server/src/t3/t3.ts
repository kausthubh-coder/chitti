import { existsSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { botMayUsePlugin, pluginOn, pluginRuleFor } from "@chitti/core/plugins.logic";
import type { PullRequestFacts, RunOrigin, T3Thread } from "@chitti/core/protocol";
import { threadInProgress } from "@chitti/core/t3Card.logic";
import { looksLikeKey } from "../cto/cto.logic.ts";
import type { EventLog } from "../events/eventLog.ts";
import {
  cliError,
  lastJson,
  observe,
  pullRequestFacts,
  type RawPullRequestView,
  resultMessage,
  sent,
  started,
  threadView,
} from "./t3.logic.ts";

export type T3Options = {
  bin: string;
  gh: string;
  baseDir: string | null;
  projects: string;
  model: string | null;
  checkEveryMs?: number;
};

export type T3 = ReturnType<typeof createT3>;

const COMMAND_MS = 60_000;
const GH_MS = 20_000;
const CHECK_EVERY_MS = 10_000;
const FIRST_CHECK_MS = 1_500;
export const STOP_MESSAGE =
  "[Chitti] Kausthubh pressed Stop on this thread. Stop now: start nothing new, leave the work as it is, and end your turn with one line on where you stopped.";
const OPUS = { provider: "claudeAgent", model: "claude-opus-5-5", option: "effort=high" };
const ASTRA = { provider: "codex", model: "gpt-6.3-astra", option: "reasoningEffort=high" };

export function createT3(
  options: T3Options,
  deps: {
    log: EventLog;
    tell: (botId: string, text: string, origin: RunOrigin) => void;
    report?: (line: string) => void;
    engineeringModel?: (botId: string, requested?: "astra") => "opus" | "astra" | "sol" | null;
  },
) {
  const { log } = deps;
  const checkEvery = options.checkEveryMs ?? CHECK_EVERY_MS;
  const firstCheck = Math.min(FIRST_CHECK_MS, checkEvery);
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const failures = new Map<string, number>();
  let closed = false;

  function enabled(botId: string) {
    const state = log.state();
    return pluginOn(state, "t3") && botMayUsePlugin(state.bots[botId]?.bot.apps ?? [], "t3");
  }

  async function run(args: string[], stdin: string | null = null): Promise<unknown> {
    if (stdin !== null && looksLikeKey(stdin))
      throw new Error("That message looks like it holds a key, token or password. T3 threads never get secrets.");
    const baseDir = options.baseDir ? ["--base-dir", options.baseDir] : [];
    const proc = Bun.spawn([options.bin, ...args.slice(0, 2), ...baseDir, ...args.slice(2)], {
      stdin: stdin === null ? "ignore" : new Blob([stdin]),
      stdout: "pipe",
      stderr: "pipe",
    });
    const timer = setTimeout(() => proc.kill(), COMMAND_MS);
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]).finally(() => clearTimeout(timer));
    const command = `t3 ${args.slice(0, 2).join(" ")}`;
    if (code !== 0) throw new Error(`${command} failed: ${cliError(stderr) || `exit ${code}`}`);
    if (!args.includes("--json")) return null;
    try {
      return lastJson(stdout);
    } catch {
      throw new Error(`${command} printed no JSON.`);
    }
  }

  function projectPath(project: string): string {
    const path = isAbsolute(project) ? project : resolve(join(options.projects, project));
    if (!existsSync(path)) throw new Error(`No project folder at ${path}.`);
    const within = relative(realpathSync(options.projects), realpathSync(path));
    if (!within || within === ".." || within.startsWith(`..${sep}`) || !statSync(path).isDirectory())
      throw new Error("Choose a project folder under the configured projects directory.");
    return realpathSync(path);
  }

  async function show(threadId: string, messages = 3) {
    const result = threadView.safeParse(
      await run(["thread", "show", "--json", "--messages", String(messages), threadId]),
    );
    if (!result.success || result.data.thread.threadId !== threadId)
      throw new Error("T3 did not return the requested thread.");
    return result.data;
  }

  async function ensureProject(path: string) {
    const known = await run(["thread", "list", "--json", "--project", path]).then(
      () => true,
      () => false,
    );
    if (!known) await run(["project", "add", path]);
  }

  function pickModel(botId: string, requested?: "astra") {
    if (options.model && options.model !== "auto") {
      if (requested === "astra") return ASTRA;
      const [provider, model] = options.model.split("/");
      return provider && model ? { provider, model, option: null } : null;
    }
    const kind = deps.engineeringModel ? deps.engineeringModel(botId, requested) : (requested ?? "opus");
    if (!kind) throw new Error("Both model plans are at their limits right now. No thread was started.");
    return kind === "astra" ? ASTRA : OPUS;
  }

  function record(thread: T3Thread) {
    const before = log.state().t3Threads[thread.id];
    if (JSON.stringify(before) !== JSON.stringify(thread)) log.append({ type: "t3.thread", thread });
  }

  function watch(threadId: string, delay = checkEvery) {
    if (closed || timers.has(threadId)) return;
    timers.set(
      threadId,
      setTimeout(() => {
        timers.delete(threadId);
        void check(threadId);
      }, delay),
    );
  }

  async function check(threadId: string) {
    const tracked = log.state().t3Threads[threadId];
    if (closed || !tracked || !threadInProgress(tracked) || !log.state().bots[tracked.botId]) return;
    let view: Awaited<ReturnType<typeof show>>;
    try {
      view = await show(threadId);
      failures.delete(threadId);
    } catch (error) {
      const misses = (failures.get(threadId) ?? 0) + 1;
      failures.set(threadId, misses);
      deps.report?.(`T3 check of ${threadId} failed: ${error}`);
      if (misses === 3 && enabled(tracked.botId))
        deps.tell(
          tracked.botId,
          `[T3] Chitti can't read T3 thread "${tracked.title}" (${threadId}) right now: ${error instanceof Error ? error.message : error}. It keeps trying; the card shows the last known state.`,
          { type: "handoff", fromBotId: `t3:${threadId}` },
        );
      watch(threadId);
      return;
    }
    const before = log.state().t3Threads[threadId];
    if (!before || before.runId !== tracked.runId) return watch(threadId);
    const after = observe(before, view, Date.now());
    record(after);
    const news = resultMessage(before, after, view);
    if (news && enabled(after.botId) && pluginRuleFor(log.state(), "t3", "read") === "allow")
      deps.tell(after.botId, news, { type: "handoff", fromBotId: `t3:${threadId}` });
    if (threadInProgress(after)) watch(threadId);
  }

  async function message(threadId: string, text: string) {
    const result = sent.safeParse(await run(["thread", "send", "--json", threadId, "-"], text));
    if (!result.success || result.data.threadId !== threadId)
      throw new Error("T3 did not confirm the message. Read the thread before sending it again.");
    const known = log.state().t3Threads[threadId];
    const queued = result.data.delivery === "queued";
    if (known) {
      const { stopAskedAt: _, ...rest } = known;
      record({
        ...rest,
        runId: result.data.runId,
        status: queued ? "queued" : "running",
        waiting: false,
        updatedAt: new Date().toISOString(),
      });
      watch(threadId, firstCheck);
    }
    return { queued };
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

  for (const thread of Object.values(log.state().t3Threads)) if (threadInProgress(thread)) watch(thread.id);

  const api = {
    show,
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
    async start(
      botId: string,
      input: { project: string; brief: string; title: string; worktree?: string; branch?: string; model?: "astra" },
    ) {
      if (!enabled(botId)) throw new Error("T3 Code is unavailable for this bot.");
      if (looksLikeKey(input.brief))
        throw new Error("That brief looks like it holds a key, token or password. T3 threads never get secrets.");
      const path = projectPath(input.project);
      const model = pickModel(botId, input.model);
      await ensureProject(path);
      const result = started.safeParse(
        await run(
          [
            "thread",
            "start",
            "--json",
            "--title",
            input.title,
            ...(input.worktree ? ["--worktree", input.worktree] : []),
            ...(input.branch ? ["--branch", input.branch] : []),
            ...(model ? ["--provider", model.provider, "--model", model.model] : []),
            ...(model?.option ? ["--option", model.option] : []),
            path,
            "-",
          ],
          input.brief,
        ),
      );
      if (!result.success) throw new Error("T3 did not return a thread id. Check the project's threads in T3 Code.");
      const { threadId, runId } = result.data;
      if (enabled(botId))
        record({
          id: threadId,
          botId,
          title: input.title,
          project: input.project,
          status: "running",
          waiting: false,
          pr: null,
          updatedAt: new Date().toISOString(),
          runId,
          ...(model ? { model: model.model } : {}),
        });
      watch(threadId, firstCheck);
      return { threadId, model: model?.model ?? null };
    },
    async send(botId: string, threadId: string, text: string) {
      const known = log.state().t3Threads[threadId];
      if (!known) throw new Error("Chitti didn't start that thread, so bots can't message it. Ask Kausthubh.");
      if (known.botId !== botId) throw new Error("Another bot owns this thread.");
      if (!enabled(botId)) throw new Error("T3 Code is unavailable for this bot.");
      return message(threadId, text);
    },
    async deliver(threadId: string, text: string) {
      await message(threadId, text);
    },
    async title(threadId: string) {
      return (await show(threadId, 0)).thread.title;
    },
    async reply(threadId: string, text: string) {
      if (!log.state().t3Threads[threadId]) throw new Error("Chitti isn't following that thread.");
      await message(threadId, text);
    },
    async stop(threadId: string) {
      const tracked = log.state().t3Threads[threadId];
      if (!tracked) throw new Error("Chitti isn't following that thread.");
      if (!threadInProgress(tracked) || tracked.stopAskedAt !== undefined) return;
      await message(threadId, STOP_MESSAGE);
      const after = log.state().t3Threads[threadId];
      if (after) record({ ...after, stopAskedAt: Date.now() });
    },
    close() {
      closed = true;
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    },
  };
  return api;
}
