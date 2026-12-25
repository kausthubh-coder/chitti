import { existsSync, realpathSync, statSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { nameOf } from "@chitti/core/bots.logic";
import { codingAccessOf, mayCodeIn } from "@chitti/core/coding.logic";
import { botMayUsePlugin, pluginOn } from "@chitti/core/plugins.logic";
import type { PullRequestFacts, RunOrigin, T3Answer, T3Model, T3Thread, ThreadDetail } from "@chitti/core/protocol";
import { saysFor } from "@chitti/core/rules.logic";
import {
  folderName,
  NO_PROJECT,
  type ThreadStage,
  theMachine,
  threadInProgress,
  threadStage,
} from "@chitti/core/t3Card.logic";
import { hostedThreadLink, threadRefOf } from "@chitti/core/t3Links.logic";
import { looksLikeKey } from "../cto/cto.logic.ts";
import type { EventLog } from "../events/eventLog.ts";
import {
  cliError,
  type Listed,
  listedThread,
  observe,
  pullRequestFacts,
  pullRequestState,
  type RawPullRequestView,
  rawThread,
  resultMessage,
  type ThreadFacts,
  threadView,
} from "./t3.logic.ts";
import {
  EFFORT_OPTIONS,
  type FileDiff,
  filesOf,
  fullDiff,
  latestTurn,
  modelChoices,
  pendingAsk,
  rankedRows,
  type Snapshot,
  type ThreadRow,
  threadDetail,
  threadFacts,
  totalsOf,
} from "./t3Api.logic.ts";
import type { T3Project, T3Providers } from "./t3Api.ts";
import { type Machine, t3Machines } from "./t3Machines.ts";

export type T3Options = {
  bin: string;
  gh: string;
  baseDir: string | null;
  dataDir: string;
  machinesAt: string;
  projects: string;
  model: string | null;
  checkEveryMs?: number;
  checkPullRequestEveryMs?: number;
  watchEveryMs?: number;
};

export type NewWork = {
  project?: string;
  machine?: string;
  brief: string;
  title: string;
  worktree?: string;
  branch?: string;
  model?: "astra";
  plan?: boolean;
};

export type T3 = ReturnType<typeof createT3>;

const COMMAND_MS = 60_000;
const GH_MS = 20_000;
const CHECK_EVERY_MS = 10_000;
const FIRST_CHECK_MS = 1_500;
const PENDING_CHECKS_MS = 60_000;
const SETTLED_CHECKS_MS = 5 * 60_000;
const FOLLOW_PULL_REQUEST_MS = 3 * 24 * 60 * 60_000;
const PROVIDERS_MS = 10 * 60_000;
const PROJECTS_MS = 60_000;
const LINKED_CHECKS = 3;
const SLOWEST_CHECK_MS = 5 * 60_000;
const OTHER_PROJECTS_MS = 3_000;
const FOUND = 10;
const KEEP_HIS_RUNS = 50;
const KEEP_HE_SAID = 20;
const KEEP_DIFFS = 20;
const CHECKS_APPEAR_MS = 60_000;
const WATCH_EVERY_MS = 30_000;
const CONTINUE: Partial<Record<ThreadStage, string>> = {
  failing: "The pull request's checks failed. Read the failures, fix them and push to the same branch.",
  conflicts: "The pull request conflicts with its base branch. Resolve the conflicts and push to the same branch.",
  failed: "That turn failed. Check what is done, then try again from there.",
};
const GONE = "Chitti isn't following that thread.";
const NOT_THERE = "T3 Code has no such thread, or it's archived.";
const MISSES_BEFORE_TELLING = 3;
const words = (error: unknown) => (error instanceof Error ? error.message : String(error));
const SECRET = "looks like it holds a key, token or password. T3 threads never get secrets.";
const OPUS = { provider: "claudeAgent", model: "claude-opus-5-5", options: [{ id: "effort", value: "high" }] };
const ASTRA = { provider: "codex", model: "gpt-6.3-astra", options: [{ id: "reasoningEffort", value: "high" }] };

export function createT3(
  options: T3Options,
  deps: {
    log: EventLog;
    tell: (botId: string, text: string, origin: RunOrigin) => void;
    report?: (line: string) => void;
    codingModel?: (botId: string, requested?: "astra") => "opus" | "astra" | null;
  },
) {
  const { log } = deps;
  const checkEvery = options.checkEveryMs ?? CHECK_EVERY_MS;
  const firstCheck = Math.min(FIRST_CHECK_MS, checkEvery);
  const timers = new Map<string, { due: number; timer: ReturnType<typeof setTimeout> }>();
  const failures = new Map<string, number>();
  const touched = new Map<string, number>();
  const diffs = new Map<string, { turn: number; files: FileDiff[] }>();
  const refreshing = new Set<string>();
  const offered = new Map<string, { list: T3Providers; until: number }>();
  const listed = new Map<string, { list: T3Project[]; until: number }>();
  let unreadable = false;
  let closed = false;
  let sweeping: ReturnType<typeof setTimeout> | null = null;

  function enabled(botId: string) {
    const state = log.state();
    return pluginOn(state, "t3") && botMayUsePlugin(state.bots[botId]?.bot.apps ?? [], "t3");
  }

  async function issueToken(scopes: string[], ttl: string): Promise<string> {
    const args = [...scopes.flatMap((scope) => ["--scope", scope]), "--ttl", ttl, "--label", "Chitti", "--token-only"];
    const baseDir = options.baseDir ? ["--base-dir", options.baseDir] : [];
    const proc = Bun.spawn([options.bin, "auth", "session", "issue", ...baseDir, ...args], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    const timer = setTimeout(() => proc.kill(), COMMAND_MS);
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]).finally(() => clearTimeout(timer));
    const token = stdout.trim().split("\n").at(-1)?.trim();
    if (code !== 0 || !token)
      throw new Error(`T3 Code didn't let Chitti sign in: ${cliError(stderr) || `exit ${code}`}`);
    return token;
  }

  const machines = t3Machines({ dataDir: options.dataDir, savedAt: options.machinesAt, issueToken });
  const apiOf = (thread: Pick<T3Thread, "machine">) => machines.of(thread.machine).api;
  const everyFor = (thread: T3Thread | undefined) => (thread?.machine ? LINKED_CHECKS * checkEvery : checkEvery);

  async function projectsOf(at: Machine): Promise<T3Project[]> {
    const key = at.machine?.id ?? "";
    const known = listed.get(key);
    if (known && known.until > Date.now()) return known.list;
    const list = await at.api.projects();
    listed.set(key, { list, until: Date.now() + PROJECTS_MS });
    return list;
  }

  function projectName(at: Machine, project: T3Project | undefined): string {
    if (!project || project.title === NO_PROJECT) return NO_PROJECT;
    if (at.machine) return folderName(project.workspaceRoot);
    const within = relative(options.projects, project.workspaceRoot);
    return within && !within.startsWith("..") ? within : folderName(project.workspaceRoot);
  }

  function projectPath(project: string): { path: string; name: string } {
    const path = isAbsolute(project) ? project : resolve(join(options.projects, project));
    if (!existsSync(path)) throw new Error(`No project folder at ${path}.`);
    const within = relative(realpathSync(options.projects), realpathSync(path));
    if (!within || within === ".." || within.startsWith(`..${sep}`) || !statSync(path).isDirectory())
      throw new Error("Choose a project folder under the configured projects directory.");
    return { path: realpathSync(path), name: within };
  }

  function allowProject(botId: string, project: string) {
    if (!mayCodeIn(codingAccessOf(log.state().bots[botId]?.bot), project))
      throw new Error(
        `${nameOf(log.state(), botId)} isn't allowed to do coding work in ${project}. Kausthubh can add it in this bot's profile, under Can use, T3 Code.`,
      );
  }

  async function projectHere(path: string): Promise<string> {
    const known = (await machines.here.api.projects()).find(
      (p) => p.workspaceRoot === path || (existsSync(p.workspaceRoot) && realpathSync(p.workspaceRoot) === path),
    )?.id;
    return known ?? machines.here.api.addProject(folderName(path), path);
  }

  async function workplace(botId: string, input: NewWork) {
    const at = input.machine ? await machines.named(input.machine) : machines.here;
    if (!at.machine) {
      if (!input.project) throw new Error("Say which project the work is in.");
      const { path, name } = projectPath(input.project);
      allowProject(botId, name);
      return { at, name, path, projectId: () => projectHere(path) };
    }
    if (!input.project) {
      allowProject(botId, NO_PROJECT);
      return { at, name: NO_PROJECT, path: null, projectId: () => at.api.scratchProject() };
    }
    const all = await projectsOf(at);
    const wanted = folderName(input.project).toLowerCase();
    const found =
      all.find((p) => folderName(p.workspaceRoot).toLowerCase() === wanted) ??
      all.find((p) => p.title.toLowerCase() === wanted);
    if (!found)
      throw new Error(
        `T3 Code on ${theMachine(at.name)} has no project called ${input.project}. It has ${all.map((p) => projectName(at, p)).join(", ")}.`,
      );
    const name = projectName(at, found);
    allowProject(botId, name);
    return { at, name, path: null, projectId: async () => found.id };
  }

  async function look(at: Machine, threadId: string) {
    const row = await at.api.row(threadId);
    if (!row) throw new Error(NOT_THERE);
    const [snapshot, machineId] = await Promise.all([
      at.api.snapshot(threadId).then(
        (view) => {
          unreadable = false;
          return view;
        },
        (error) => {
          if (!unreadable) deps.report?.(`T3 details of ${threadId} failed: ${error}`);
          unreadable = true;
          return null;
        },
      ),
      machines.idOf(at),
    ]);
    return { view: threadView(row, snapshot, hostedThreadLink(machineId, threadId)), snapshot };
  }

  async function locate(text: string): Promise<{ at: Machine; row: ThreadRow }> {
    const { id, machine } = threadRefOf(text);
    const all = await machines.all();
    const ids = machine ? await Promise.all(all.map((at) => machines.idOf(at).catch(() => null))) : [];
    const places = machine ? all.filter((_, index) => ids[index] === machine) : all;
    if (!places.length) throw new Error("That thread is on a computer T3 Code on the Mac isn't linked to.");
    const lookIn = async (some: Machine[]) => {
      const looked = await Promise.allSettled(some.map(async (at) => ({ at, row: await at.api.row(id) })));
      return {
        found: looked.flatMap(({ status, ...rest }) =>
          status === "fulfilled" && "value" in rest && rest.value.row ? [{ ...rest.value, row: rest.value.row }] : [],
        )[0],
        failed: looked.find((result) => result.status === "rejected")?.reason,
      };
    };
    const near = await lookIn(places.filter((at) => !at.machine));
    if (near.found) return near.found;
    const far = await lookIn(places.filter((at) => at.machine));
    if (far.found) return far.found;
    const failed = near.failed ?? far.failed;
    if (failed) throw new Error(`Chitti couldn't look everywhere for that thread. ${words(failed)}`);
    throw new Error(`No thread like that on ${places.map((at) => theMachine(at.name)).join(" or ")}.`);
  }

  async function threadFor(botId: string, text: string): Promise<T3Thread> {
    const known = log.state().t3Threads[threadRefOf(text).id];
    if (known?.botId === botId) return known;
    if (known && !known.his) throw new Error("Another bot owns this thread.");
    if (known) return { ...known, botId };
    const { at, row } = await locate(text);
    return hisThread(botId, at, row);
  }

  async function hisThread(botId: string, at: Machine, row: ThreadRow): Promise<T3Thread> {
    const [projects, machineId] = await Promise.all([projectsOf(at), machines.idOf(at)]);
    const view = threadView(row, null, hostedThreadLink(machineId, row.id));
    const { latestRunId } = view.thread;
    return observe(
      {
        id: row.id,
        botId,
        ...(at.machine ? { machine: at.machine } : {}),
        his: true,
        title: row.title,
        project: projectName(
          at,
          projects.find((p) => p.id === row.projectId),
        ),
        status: view.thread.status,
        waiting: false,
        pr: null,
        updatedAt: row.updatedAt,
        ...(latestRunId ? { runId: latestRunId } : {}),
      },
      view,
      Date.now(),
    );
  }

  const watchers = () =>
    Object.keys(log.state().t3Watch ?? {}).filter((botId) => log.state().bots[botId] && enabled(botId));
  const watching = (t: T3Thread) => t.watched === "thread" || (t.watched === "all" && !!log.state().t3Watch?.[t.botId]);
  const watchedIdle = () =>
    Object.values(log.state().t3Threads).filter(
      (t) => watching(t) && !threadInProgress(t) && log.state().bots[t.botId] && enabled(t.botId),
    );

  async function sweepOn(at: Machine, bots: string[]) {
    const rows = await rowsOn(at, undefined);
    for (const row of rows) {
      if (closed) return;
      const known = log.state().t3Threads[row.id];
      if (known) {
        const runId = row.latestRunId;
        if (!watching(known) || threadInProgress(known) || !runId || runId === known.runId) continue;
        record({ ...known, status: "running", waiting: false, runId });
        watch(row.id, firstCheck);
        continue;
      }
      const [botId] = bots;
      if (!botId || row.lineage?.relationshipToParent === "subagent") continue;
      const thread = { ...(await hisThread(botId, at, row)), watched: "all" as const };
      record(thread);
      follow(thread);
    }
  }

  async function sweep() {
    sweeping = null;
    if (closed) return;
    const bots = watchers();
    const idle = watchedIdle();
    if (bots.length || idle.length) {
      const places = await machines.all().catch(() => []);
      const wanted = places.filter(
        (at) => bots.length || idle.some((t) => (t.machine?.id ?? null) === (at.machine?.id ?? null)),
      );
      await Promise.all(
        wanted.map((at) => sweepOn(at, bots).catch((error) => deps.report?.(`T3 watch sweep failed: ${error}`))),
      );
    }
    if (!closed) sweeping = setTimeout(sweep, options.watchEveryMs ?? WATCH_EVERY_MS);
  }

  async function rowsOn(at: Machine, find: string | undefined): Promise<ThreadRow[]> {
    const [open, found] = await Promise.all([at.api.openThreads(), find ? at.api.search(find, FOUND) : null]);
    if (find && found) return rankedRows(find, [...open, ...found.threads], found.ids).slice(0, FOUND);
    return open
      .filter((row) => !row.settledAt && !row.archivedAt && row.lineage?.relationshipToParent !== "subagent")
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async function baseBranch(path: string): Promise<string> {
    const git = async (...args: string[]) => {
      const proc = Bun.spawn(["git", "-C", path, ...args], { stdin: "ignore", stdout: "pipe", stderr: "ignore" });
      const [printed, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
      return code === 0 ? printed.trim() : "";
    };
    const remote = await git("rev-parse", "--abbrev-ref", "origin/HEAD");
    return remote.replace(/^origin\//, "") || (await git("branch", "--show-current")) || "main";
  }

  function pickModel(botId: string, requested?: "astra") {
    if (options.model && options.model !== "auto") {
      if (requested === "astra") return ASTRA;
      const [provider, model] = options.model.split("/");
      if (!provider || !model) throw new Error("Chitti's T3 model setting needs a provider and a model.");
      return { provider, model, options: [] };
    }
    const kind = deps.codingModel ? deps.codingModel(botId, requested) : (requested ?? "opus");
    if (!kind) throw new Error("Both model plans are at their limits right now. No thread was started.");
    return kind === "astra" ? ASTRA : OPUS;
  }

  function record(thread: T3Thread) {
    const before = log.state().t3Threads[thread.id];
    if (JSON.stringify(before) !== JSON.stringify(thread)) log.append({ type: "t3.thread", thread });
  }

  function watch(threadId: string, delay = everyFor(log.state().t3Threads[threadId])) {
    if (closed) return;
    const due = Date.now() + delay;
    const waiting = timers.get(threadId);
    if (waiting && waiting.due <= due) return;
    clearTimeout(waiting?.timer);
    const timer = setTimeout(() => {
      timers.delete(threadId);
      void check(threadId);
    }, delay);
    timers.set(threadId, { due, timer });
  }

  function follow(thread: T3Thread) {
    if (threadInProgress(thread)) return watch(thread.id);
    if (thread.pr?.state !== "open" || Date.now() - Date.parse(thread.updatedAt) > FOLLOW_PULL_REQUEST_MS) return;
    const settled = thread.checks && !thread.checks.pending && thread.checks.passed + thread.checks.failed > 0;
    watch(thread.id, options.checkPullRequestEveryMs ?? (settled ? SETTLED_CHECKS_MS : PENDING_CHECKS_MS));
  }

  function touch(threadId: string) {
    touched.set(threadId, (touched.get(threadId) ?? 0) + 1);
  }

  function heSaid(thread: T3Thread, text: string): T3Thread {
    const said = { at: Date.now(), text: text.length > 500 ? `${text.slice(0, 499)}…` : text };
    return { ...thread, heSaid: [...(thread.heSaid ?? []), said].slice(-KEEP_HE_SAID) };
  }

  async function changedFiles(threadId: string, view: Snapshot): Promise<FileDiff[]> {
    const turn = latestTurn(view);
    if (!turn) return [];
    const known = diffs.get(threadId);
    if (known?.turn === turn) return known.files;
    const parsed = fullDiff.safeParse(await apiOf(followed(threadId)).diff(threadId, turn));
    const files = parsed.success ? filesOf(parsed.data.diff) : [];
    diffs.delete(threadId);
    diffs.set(threadId, { turn, files });
    if (diffs.size > KEEP_DIFFS) diffs.delete(diffs.keys().next().value!);
    return files;
  }

  async function factsOf(threadId: string, view: Snapshot): Promise<ThreadFacts> {
    const files = await changedFiles(threadId, view).catch(() => []);
    return { ...threadFacts(view), ...(files.length ? { changes: totalsOf(files) } : {}) };
  }

  function missed(tracked: T3Thread, error: unknown) {
    const misses = (failures.get(tracked.id) ?? 0) + 1;
    failures.set(tracked.id, misses);
    if (misses <= MISSES_BEFORE_TELLING) deps.report?.(`T3 check of ${tracked.id} failed: ${error}`);
    if (misses === MISSES_BEFORE_TELLING) {
      const now = log.state().t3Threads[tracked.id];
      if (now) record({ ...now, away: true });
      if (enabled(tracked.botId))
        deps.tell(
          tracked.botId,
          `[T3] Chitti can't read T3 thread "${tracked.title}" (${tracked.id}) right now. ${words(error)} It keeps trying; the card shows the last known state.`,
          { type: "handoff", fromBotId: `t3:${tracked.id}` },
        );
    }
    const slower = misses < MISSES_BEFORE_TELLING ? 1 : 2 ** (misses - MISSES_BEFORE_TELLING + 1);
    watch(tracked.id, Math.min(everyFor(tracked) * slower, SLOWEST_CHECK_MS));
  }

  async function check(threadId: string, evenIfIdle = false) {
    const tracked = log.state().t3Threads[threadId];
    if (closed || !tracked || !log.state().bots[tracked.botId]) return;
    if (!evenIfIdle && !threadInProgress(tracked)) return followPullRequest(threadId);
    const seen = touched.get(threadId);
    let found: Awaited<ReturnType<typeof look>>;
    try {
      found = await look(machines.of(tracked.machine), threadId);
      failures.delete(threadId);
    } catch (error) {
      return missed(tracked, error);
    }
    const { view, snapshot } = found;
    const facts = snapshot ? await factsOf(threadId, snapshot) : undefined;
    const before = log.state().t3Threads[threadId];
    if (closed || !before) return;
    if (touched.get(threadId) !== seen) return watch(threadId, firstCheck);
    const after = observe(before, view, Date.now(), facts);
    const ended = threadInProgress(before) && !threadInProgress(after);
    if (ended) {
      delete after.checks;
      delete after.prHold;
    }
    record(after);
    const news = resultMessage(before, after, view);
    const told = after.watched !== "all" || watching(after);
    if (news && told && enabled(after.botId) && saysFor(log.state(), "plugin.t3", "read", after.botId) === "does")
      deps.tell(after.botId, news, { type: "handoff", fromBotId: `t3:${threadId}` });
    if (ended) await followPullRequest(threadId);
    else follow(after);
  }

  function refresh(threadId: string) {
    if (refreshing.has(threadId)) return;
    refreshing.add(threadId);
    void check(threadId, true).finally(() => refreshing.delete(threadId));
  }

  async function followPullRequest(threadId: string) {
    const pr = log.state().t3Threads[threadId]?.pr;
    if (pr?.state !== "open") return;
    const seen = await viewPullRequest(pr);
    const now = log.state().t3Threads[threadId];
    if (closed || !now || now.pr?.url !== pr.url) return;
    if (seen) {
      const { checks: _, prHold: __, ...rest } = now;
      const { state, prHold } = pullRequestState(seen.raw);
      const { checks } = seen.facts;
      const unregistered =
        !(checks.passed + checks.failed + checks.pending) && Date.now() - Date.parse(now.updatedAt) < CHECKS_APPEAR_MS;
      record({
        ...rest,
        pr: { ...pr, state },
        ...(state === "open" && !unregistered ? { checks } : {}),
        ...(state === "open" && prHold ? { prHold } : {}),
      });
    }
    follow(log.state().t3Threads[threadId]!);
  }

  async function answerWith(at: Machine, threadId: string, text: string): Promise<boolean> {
    const ask = pendingAsk(await at.api.snapshot(threadId));
    if (ask?.kind !== "question") return false;
    const [only, ...more] = ask.questions;
    if (!only || more.length)
      throw new Error(
        `The thread is waiting on ${ask.questions.length} questions. Kausthubh can answer them on its card.`,
      );
    await at.api.dispatch({
      type: "runtime-request.respond",
      threadId,
      requestId: ask.id,
      answers: { [only.id]: only.many ? [text] : text },
    });
    return true;
  }

  async function post(thread: Pick<T3Thread, "id" | "machine">, text: string) {
    if (looksLikeKey(text)) throw new Error(`That message ${SECRET}`);
    const { id } = thread;
    const at = machines.of(thread.machine);
    touch(id);
    const row = await at.api.row(id);
    if (!row) throw new Error(NOT_THERE);
    const answered = !!row.pendingRuntimeRequest && (await answerWith(at, id, text));
    const sent = answered ? { runId: row.activeRunId ?? row.latestRunId, queued: false } : await at.api.send(id, text);
    touch(id);
    return sent;
  }

  async function message(thread: T3Thread, text: string, his = false) {
    const { runId, queued } = await post(thread, text);
    const now = log.state().t3Threads[thread.id];
    const {
      stopAskedAt: _,
      planReady: __,
      error: ___,
      ask: ____,
      away: _____,
      ...rest
    } = now?.botId === thread.botId ? now : thread;
    const next: T3Thread = {
      ...rest,
      ...(rest.watched === "all" ? { watched: "thread" as const } : {}),
      ...(runId ? { runId } : {}),
      status: queued ? "queued" : "running",
      waiting: false,
      updatedAt: new Date().toISOString(),
      ...(his && runId ? { hisRuns: [...(rest.hisRuns ?? []), runId].slice(-KEEP_HIS_RUNS) } : {}),
    };
    record(his ? heSaid(next, `He wrote to it: ${text}`) : next);
    watch(thread.id, firstCheck);
    return { queued };
  }

  async function halt(thread: Pick<T3Thread, "id" | "machine">) {
    const api = apiOf(thread);
    const { runs } = (await api.snapshot(thread.id)).projection;
    for (const run of runs)
      if (run.status === "queued")
        await api.dispatch({ type: "queued-run.cancel", threadId: thread.id, runId: run.id });
    await api.dispatch({ type: "thread.stop", threadId: thread.id, reason: "Stopped from Chitti" });
  }

  async function stopFollowed(threadId: string, his: boolean) {
    const tracked = followed(threadId);
    if (!threadInProgress(tracked) || tracked.stopAskedAt !== undefined) return;
    touch(threadId);
    record({ ...tracked, stopAskedAt: Date.now() });
    try {
      await halt(tracked);
    } catch (error) {
      const { stopAskedAt: _, ...rest } = followed(threadId);
      record(rest);
      throw error;
    }
    if (his) record(heSaid(followed(threadId), "He stopped it."));
    await check(threadId, true);
  }

  async function viewPullRequest(pr: { url: string; number: number }) {
    const proc = Bun.spawn(
      [
        options.gh,
        "pr",
        "view",
        pr.url,
        "--json",
        "title,headRefName,headRefOid,baseRefName,additions,deletions,changedFiles,statusCheckRollup,state,isDraft,mergeable",
      ],
      { stdin: "ignore", stdout: "pipe", stderr: "ignore" },
    );
    const timer = setTimeout(() => proc.kill(), GH_MS);
    try {
      const [stdout, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
      if (code !== 0) return null;
      const raw = JSON.parse(stdout) as RawPullRequestView;
      return { raw, facts: pullRequestFacts(pr, raw) };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async function providersFor({ machine }: T3Thread): Promise<T3Providers> {
    const key = machine?.id ?? "";
    const known = offered.get(key);
    if (known && known.until > Date.now()) return known.list;
    const list = await machines.of(machine).api.providers();
    offered.set(key, { list, until: Date.now() + PROVIDERS_MS });
    return list;
  }

  function followed(threadId: string): T3Thread {
    const tracked = log.state().t3Threads[threadId];
    if (!tracked) throw new Error(GONE);
    return tracked;
  }

  function idle(threadId: string): T3Thread {
    const tracked = followed(threadId);
    if (threadInProgress(tracked)) throw new Error("The thread is already working.");
    return tracked;
  }

  for (const thread of Object.values(log.state().t3Threads)) follow(thread);
  sweeping = setTimeout(sweep, firstCheck);

  const api = {
    async show(threadId: string) {
      return (await look(machines.of(followed(threadId).machine), threadId)).view;
    },
    threadFor,
    async read(text: string) {
      const known = log.state().t3Threads[threadRefOf(text).id];
      const { at, id } = known
        ? { at: machines.of(known.machine), id: known.id }
        : await locate(text).then(({ at, row }) => ({ at, id: row.id }));
      const [{ view }, machineId] = await Promise.all([look(at, id), machines.idOf(at)]);
      return { ...view, where: theMachine(at.name), machineId };
    },
    async list({ machine, find }: { machine?: string; find?: string }) {
      const places = machine ? [await machines.named(machine)] : await machines.all();
      return Promise.all(
        places.map(async (at): Promise<{ on: string; threads: Listed[]; problem?: string }> => {
          const on = theMachine(at.name);
          try {
            const [rows, projects] = await Promise.all([rowsOn(at, find), projectsOf(at)]);
            const names = new Map(projects.map((p) => [p.id, projectName(at, p)]));
            const said = ({ latestVisibleMessage: m }: ThreadRow) => (m?.role === "assistant" ? m.text : null);
            return {
              on,
              threads: rows.map((row) =>
                listedThread(rawThread(row), names.get(row.projectId) ?? NO_PROJECT, said(row)),
              ),
            };
          } catch (error) {
            const last = Object.values(log.state().t3Threads).filter((t) => t.machine?.id === at.machine?.id);
            return { on, threads: last.filter(threadInProgress), problem: words(error) };
          }
        }),
      );
    },
    async pullRequest(pr: { url: string; number: number }): Promise<PullRequestFacts | null> {
      return (await viewPullRequest(pr))?.facts ?? null;
    },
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
    async projects(): Promise<string[]> {
      const elsewhere = async () => {
        const linked = (await machines.all()).filter((at) => at.machine);
        const lists = await Promise.all(linked.map((at) => projectsOf(at).catch(() => [])));
        return lists.flatMap((list, index) => list.map((p) => projectName(linked[index]!, p)));
      };
      const [folders, others] = await Promise.all([
        readdir(options.projects, { withFileTypes: true }).catch(() => []),
        Promise.race([elsewhere().catch(() => []), Bun.sleep(OTHER_PROJECTS_MS).then(() => [])]),
      ]);
      const here = folders
        .filter((f) => f.isDirectory() && !f.name.startsWith(".") && existsSync(join(options.projects, f.name, ".git")))
        .map((f) => f.name);
      return [...new Set([...here, ...others.filter((name) => name !== NO_PROJECT)])].sort((a, b) =>
        a.localeCompare(b),
      );
    },
    async mayStart(botId: string, input: NewWork) {
      if (!enabled(botId)) throw new Error("T3 Code is unavailable for this bot.");
      if (looksLikeKey(input.brief)) throw new Error(`That brief ${SECRET}`);
      return workplace(botId, input);
    },
    async start(botId: string, input: NewWork, by: "bot" | "you" = "bot") {
      const { at, name, path, projectId } = await api.mayStart(botId, input);
      const { mode } = codingAccessOf(log.state().bots[botId]?.bot);
      const model = pickModel(botId, input.model);
      const { threadId, runId } = await at.api
        .launch({
          projectId: await projectId(),
          title: input.title,
          model,
          mode,
          plan: input.plan === true,
          worktree: input.worktree ?? (by === "you" && path ? await baseBranch(path) : null),
          branch: input.branch ?? null,
          text: input.brief,
        })
        .catch((error) => {
          throw new Error(`T3 Code didn't start the thread: ${error instanceof Error ? error.message : error}`);
        });
      const thread: T3Thread = {
        id: threadId,
        botId,
        ...(at.machine ? { machine: at.machine } : {}),
        title: input.title,
        project: name,
        status: "running",
        waiting: false,
        pr: null,
        updatedAt: new Date().toISOString(),
        runId,
        model: model.model,
        mode,
        ...(model.options[0] ? { effort: model.options[0].value } : {}),
        ...(by === "you" ? { hisRuns: [runId] } : {}),
      };
      if (enabled(botId)) record(by === "you" ? heSaid(thread, `He started it himself: ${input.brief}`) : thread);
      watch(threadId, firstCheck);
      return { threadId, model: model.model };
    },
    async send(thread: T3Thread, text: string) {
      if (!enabled(thread.botId)) throw new Error("T3 Code is unavailable for this bot.");
      if (!mayCodeIn(codingAccessOf(log.state().bots[thread.botId]?.bot), thread.project))
        throw new Error(`You aren't allowed to do coding work in ${thread.project} anymore. Ask Kausthubh.`);
      return message(thread, text);
    },
    async deliver(threadId: string, text: string) {
      const known = log.state().t3Threads[threadId];
      if (known) await message(known, text);
      else {
        const { at } = await locate(threadId);
        await post({ id: threadId, machine: at.machine }, text);
      }
    },
    async title(threadId: string) {
      return (await locate(threadId)).row.title;
    },
    async reply(threadId: string, text: string) {
      await message(followed(threadId), text, true);
    },
    keep(thread: T3Thread) {
      record(thread);
      follow(thread);
    },
    watchThread(thread: T3Thread, on: boolean) {
      const { watched: _, ...rest } = thread;
      const next: T3Thread = on ? { ...rest, watched: "thread" } : rest;
      record(next);
      follow(next);
      return next;
    },
    async watchAll(botId: string, on: boolean) {
      const was = !!log.state().t3Watch?.[botId];
      if (was !== on) log.append({ type: "t3.watch", botId, on });
      if (!on) return [];
      const places = await machines.all();
      await Promise.all(places.map((at) => sweepOn(at, [botId])));
      return Object.values(log.state().t3Threads).filter((t) => t.botId === botId && watching(t));
    },
    async answer(threadId: string, { ask: askId, answers, decision }: T3Answer) {
      const t3 = apiOf(followed(threadId));
      const ask = pendingAsk(await t3.snapshot(threadId));
      if (ask?.id !== askId) {
        void check(threadId, true);
        throw new Error("That was already answered, or the thread moved on.");
      }
      const given = Object.values(answers ?? {}).flat();
      if (given.some(looksLikeKey)) throw new Error(`That answer ${SECRET}`);
      if (ask.kind === "approval" ? !decision : ask.questions.some((q) => !answers?.[q.id]?.length))
        throw new Error("Answer every question first.");
      touch(threadId);
      await t3.dispatch({
        type: "runtime-request.respond",
        threadId,
        requestId: askId,
        ...(ask.kind === "approval" ? { decision } : { answers }),
      });
      const what =
        ask.kind === "approval"
          ? `He ${decision === "accept" ? "allowed" : "refused"} this: ${[ask.text, ask.command].filter(Boolean).join(": ")}`
          : ask.questions
              .map((q) => `He answered "${q.question}" with "${[answers![q.id]].flat().join(", ")}"`)
              .join(". ");
      record(heSaid(followed(threadId), what));
      await check(threadId, true);
    },
    async stop(threadId: string) {
      await stopFollowed(threadId, true);
    },
    async stopFor(thread: T3Thread) {
      if (log.state().t3Threads[thread.id]?.botId === thread.botId) await stopFollowed(thread.id, false);
      else await halt(thread);
    },
    async continue(threadId: string) {
      const stage = threadStage(idle(threadId));
      const t3 = apiOf(followed(threadId));
      if (stage === "failed") {
        const { runs, turnItems } = (await t3.snapshot(threadId)).projection;
        const last = runs.at(-1);
        const began = turnItems.some(
          (t) => t.runId === last?.id && ["assistant_message", "reasoning"].includes(t.type),
        );
        if (last && !began) {
          const retried = await t3.dispatch({ type: "prepared-run.retry", threadId, runId: last.id }).then(
            () => true,
            () => false,
          );
          if (retried) {
            touch(threadId);
            const { error: _, ...rest } = followed(threadId);
            record(heSaid({ ...rest, status: "running", runId: last.id }, "He pressed Try again."));
            return watch(threadId, firstCheck);
          }
        }
      }
      await message(followed(threadId), CONTINUE[stage] ?? "Continue where you left off.", true);
    },
    async build(threadId: string) {
      const thread = idle(threadId);
      if (!thread.planReady) throw new Error("There's no plan waiting.");
      await apiOf(thread).dispatch({ type: "thread.interaction-mode.set", threadId, interactionMode: "default" });
      await message(thread, "The plan is approved. Build it.", true);
    },
    async configure(threadId: string, { model, effort }: T3Model) {
      const thread = followed(threadId);
      const view = await apiOf(thread).snapshot(threadId);
      const { providerInstanceId } = view.projection.thread;
      const providers = await providersFor(thread);
      const choice = modelChoices(view, providers).find((m) => m.id === model);
      if (!choice || (effort && !choice.efforts.some((e) => e.id === effort)))
        throw new Error("T3 Code doesn't offer that for this thread.");
      const option = providers
        .find((p) => p.instanceId === providerInstanceId)
        ?.models.find((m) => m.slug === model)
        ?.capabilities?.optionDescriptors?.find((o) => EFFORT_OPTIONS.includes(o.id))?.id;
      await apiOf(thread).dispatch({
        type: "thread.model-selection.set",
        threadId,
        modelSelection: {
          instanceId: providerInstanceId,
          model,
          options: effort && option ? [{ id: option, value: effort }] : [],
        },
      });
      touch(threadId);
      const { effort: _, ...rest } = followed(threadId);
      record(
        heSaid(
          { ...rest, model, ...(effort ? { effort } : {}) },
          `He changed its model to ${choice.label}${effort ? ` with ${effort} effort` : ""}.`,
        ),
      );
    },
    async detail(threadId: string): Promise<ThreadDetail> {
      const thread = followed(threadId);
      const view = await apiOf(thread).snapshot(threadId);
      const [files, models] = await Promise.all([
        changedFiles(threadId, view).catch(() => []),
        providersFor(thread).catch(() => []),
      ]);
      const tracked = followed(threadId);
      const working = view.projection.runs.some((r) =>
        ["preparing", "queued", "starting", "running", "waiting"].includes(r.status),
      );
      if (working !== threadInProgress(tracked) || pendingAsk(view)?.id !== tracked.ask?.id) refresh(threadId);
      return threadDetail(view, tracked, files, models);
    },
    async diff(threadId: string, path: string): Promise<string[]> {
      const files = await changedFiles(threadId, await apiOf(followed(threadId)).snapshot(threadId));
      const file = files.find((f) => f.path === path);
      if (!file) throw new Error("That file isn't in the thread's changes anymore.");
      return file.lines;
    },
    follow(threadId: string) {
      return followPullRequest(threadId);
    },
    close() {
      closed = true;
      if (sweeping) clearTimeout(sweeping);
      for (const { timer } of timers.values()) clearTimeout(timer);
      timers.clear();
    },
  };
  return api;
}
