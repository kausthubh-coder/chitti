import { plainLine } from "@chitti/core/markdown.logic";
import type { PullRequestFacts, T3Thread } from "@chitti/core/protocol";
import { folderName, threadInProgress, threadPlace } from "@chitti/core/t3Card.logic";
import { looksLikeKey } from "../cto/cto.logic.ts";
import { isOpen, type Snapshot, type ThreadRow, withoutSecrets } from "./t3Api.logic.ts";

export type RawThread = {
  threadId: string;
  title: string;
  status: string;
  model?: string;
  providerInstanceId?: string;
  pendingRequestCount?: number;
  pullRequests?: { url: string; number: number; state?: string | null }[];
  worktreePath?: string | null;
  link?: string;
  branch?: string | null;
  latestRunId?: string | null;
  activeRunId?: string | null;
  updatedAt: string;
};

export type ThreadView = {
  thread: RawThread;
  messages: { role: string; text: string; runId?: string | null }[];
  error?: string | null;
};

function statusOf(row: ThreadRow): string {
  const status = row.activityRunStatus ?? row.status;
  if (status === "waiting") return row.pendingRuntimeRequest ? "waiting" : "running";
  const awaits = row.pendingBackgroundTasks.some(
    ({ kind, awaited }) => awaited === true || !["command", "monitor"].includes(kind),
  );
  return awaits && status !== "failed" && !isOpen({ status }) ? "running" : status;
}

export function rawThread(row: ThreadRow, link?: string): RawThread {
  const links = row.pullRequests?.filter((pr) => pr.source !== "stack-dismissed") ?? [];
  const pullRequests = (links.length || !row.linkedPullRequest ? links : [row.linkedPullRequest]).map((pr) => ({
    url: pr.url,
    number: pr.number,
    state: pr.snapshot?.state ?? null,
  }));
  return {
    threadId: row.id,
    title: row.title,
    status: statusOf(row),
    model: row.modelSelection.model,
    providerInstanceId: row.modelSelection.instanceId,
    pendingRequestCount: row.pendingRuntimeRequest ? 1 : 0,
    pullRequests,
    worktreePath: row.worktreePath,
    branch: row.branch,
    latestRunId: row.latestRunId,
    activeRunId: row.activeRunId,
    updatedAt: row.updatedAt,
    ...(link ? { link } : {}),
  };
}

const ROLES: Record<string, string> = { user_message: "user", assistant_message: "assistant" };

export function threadView(row: ThreadRow, view: Snapshot | null, link?: string): ThreadView {
  const said = view?.projection.turnItems.flatMap((item) => {
    const role = ROLES[item.type];
    if (!role || !item.text?.trim()) return [];
    return [{ role: item.createdBy === "system" ? "system" : role, text: item.text, runId: item.runId }];
  });
  const latest = row.latestVisibleMessage;
  return {
    thread: rawThread(row, link),
    messages: said ?? (latest ? [{ role: latest.role, text: latest.text, runId: row.latestRunId }] : []),
    error: row.status === "failed" ? row.lastError : null,
  };
}

export function cliError(stderr: string): string {
  const line = stderr
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("at "))
    .at(0)
    ?.replace(/^\[[\d:.]+\]\s+\w+\s+\(#\d+\):\s*/, "");
  if (!line) return "";
  if (looksLikeKey(line)) return "[private error hidden]";
  return line.length > 300 ? `${line.slice(0, 299)}…` : line;
}

export function pullRequestOf(raw: RawThread): T3Thread["pr"] {
  const pr = raw.pullRequests?.at(-1) ?? null;
  return pr ? { url: pr.url, number: pr.number, state: pr.state ?? "open" } : null;
}

const ordinal = (runId: string | null | undefined) => {
  const match = runId ? /:ordinal:(\d+)$/.exec(runId) : null;
  return match ? Number(match[1]) : null;
};

const changedSince = (raw: RawThread, tracked: T3Thread) => Date.parse(raw.updatedAt) >= Date.parse(tracked.updatedAt);

function ourRunHasEnded(raw: RawThread, tracked: T3Thread) {
  const { runId } = tracked;
  if (raw.activeRunId || ["preparing", "queued", "starting", "running"].includes(raw.status)) return false;
  if (!runId || raw.latestRunId === runId) return true;
  const latest = ordinal(raw.latestRunId);
  const ours = ordinal(runId);
  if (latest === null || ours === null) return false;
  const cancelledBeforeItStarted = latest < ours && changedSince(raw, tracked);
  return latest >= ours || cancelledBeforeItStarted;
}

function waitingBehind(raw: RawThread, runId: string | undefined) {
  const active = ordinal(raw.activeRunId);
  const ours = ordinal(runId);
  return active !== null && ours !== null && active < ours;
}

export function lastReply(messages: ThreadView["messages"]): string | null {
  const text = messages.findLast((m) => m.role === "assistant" && m.text.trim())?.text.trim();
  if (!text) return null;
  return looksLikeKey(text) ? "[private reply hidden]" : withoutSecrets(text);
}

function replyLine(reply: string | null): string | undefined {
  const line = reply ? plainLine(reply) : "";
  if (!line) return undefined;
  return line.length > 140 ? `${line.slice(0, 139)}…` : line;
}

export type ThreadFacts = Partial<
  Pick<T3Thread, "ask" | "planReady" | "progress" | "error" | "mode" | "effort" | "changes">
>;

const knownFacts = (tracked: T3Thread): ThreadFacts => ({
  ...(tracked.mode ? { mode: tracked.mode } : {}),
  ...(tracked.effort ? { effort: tracked.effort } : {}),
  ...(tracked.changes ? { changes: tracked.changes } : {}),
});

export function observe(tracked: T3Thread, view: ThreadView, now: number, facts?: ThreadFacts): T3Thread {
  const raw = view.thread;
  const waiting = raw.status === "waiting" || (raw.pendingRequestCount ?? 0) > 0;
  const ended = !waiting && ourRunHasEnded(raw, tracked);
  const status = ended ? raw.status : waiting ? "waiting" : waitingBehind(raw, tracked.runId) ? "queued" : "running";
  const current = view.messages.at(-1);
  const line =
    current?.role === "assistant" && (!current.runId || current.runId === (raw.activeRunId ?? raw.latestRunId))
      ? replyLine(lastReply([current]))
      : tracked.line;
  const { ask, planReady, error, ...lasting } = facts ?? knownFacts(tracked);
  const pr = pullRequestOf(raw);
  const samePr = pr && tracked.pr?.url === pr.url;
  const next: T3Thread = {
    id: tracked.id,
    botId: tracked.botId,
    ...(tracked.machine ? { machine: tracked.machine } : {}),
    ...(tracked.his ? { his: tracked.his } : {}),
    title: looksLikeKey(raw.title) ? "[private title hidden]" : raw.title,
    project: tracked.project,
    status,
    waiting,
    pr: samePr && tracked.pr?.state === "merged" ? tracked.pr : pr,
    updatedAt: ended || changedSince(raw, tracked) ? raw.updatedAt : tracked.updatedAt,
    ...(tracked.runId ? { runId: tracked.runId } : {}),
    ...(line ? { line, lineAt: line === tracked.line ? (tracked.lineAt ?? now) : now } : {}),
    ...(raw.model ? { model: raw.model } : tracked.model ? { model: tracked.model } : {}),
    ...(raw.worktreePath ? { worktree: folderName(raw.worktreePath) } : {}),
    ...(raw.link?.startsWith("https://") ? { link: raw.link } : {}),
    ...lasting,
    ...(waiting && ask ? { ask } : {}),
    ...(ended && planReady ? { planReady } : {}),
    ...(ended && error ? { error } : {}),
    ...(samePr && tracked.checks ? { checks: tracked.checks } : {}),
    ...(samePr && tracked.prHold ? { prHold: tracked.prHold } : {}),
    ...(tracked.hisRuns ? { hisRuns: tracked.hisRuns } : {}),
    ...(tracked.heSaid ? { heSaid: tracked.heSaid } : {}),
    ...(tracked.watched ? { watched: tracked.watched } : {}),
  };
  if (tracked.stopAskedAt !== undefined && threadInProgress(next)) next.stopAskedAt = tracked.stopAskedAt;
  return next;
}

export function resultMessage(before: T3Thread, after: T3Thread, view: ThreadView): string | null {
  const name = `T3 thread "${after.title}" (${after.id}) ${threadPlace(after)}`;
  const reply = lastReply(view.messages);
  const said = reply ? `\nIts last message:\n${reply.slice(0, 3000)}` : "";
  const pr = after.pr ? `\nPR #${after.pr.number} is ${after.pr.state}: ${after.pr.url}` : "";
  if (after.waiting && !before.waiting && after.ask)
    return `[T3] ${name} needs Kausthubh's answer. He can answer on its card in this chat. It asks:\n${[after.ask.text, ...(after.ask.options ?? []).map((option) => `- ${option}`)].join("\n")}`;
  if (after.waiting && !before.waiting)
    return `[T3] ${name} needs Kausthubh's answer in T3 Code.${said || " Its question isn't readable from here; ask him to open the thread."}`;
  if (!threadInProgress(before) || threadInProgress(after)) return null;
  if (after.status === "completed" && after.planReady)
    return `[T3] ${name} has a plan ready. Kausthubh can read it and start it from its card in this chat.${said}`;
  if (after.status === "completed") return `[T3] ${name} finished.${pr}${said}`;
  const reason = view.error ? cliError(view.error) : after.error;
  const error = reason ? `\nError: ${reason}` : "";
  return `[T3] ${name} ended without finishing (${after.status}).${error}${pr}${said || "\nNo reply from the thread."}`;
}

const LISTED = 15;

export type Listed = Pick<T3Thread, "id" | "title" | "project" | "status" | "waiting" | "pr" | "updatedAt" | "line">;

export function listedThread(raw: RawThread, project: string, latest: string | null | undefined): Listed {
  const line = latest ? replyLine(looksLikeKey(latest) ? null : withoutSecrets(latest)) : undefined;
  const waiting = (raw.pendingRequestCount ?? 0) > 0;
  return {
    id: raw.threadId,
    title: looksLikeKey(raw.title) ? "[private title hidden]" : raw.title,
    project,
    status: raw.status,
    waiting,
    pr: pullRequestOf(raw),
    updatedAt: raw.updatedAt,
    ...(line ? { line } : {}),
  };
}

export function threadLines(threads: Listed[], followed: (id: string) => boolean): string {
  const lines = threads
    .slice(0, LISTED)
    .map((t) => `${threadLine(t)}${followed(t.id) ? " [you follow this one]" : ""}`);
  const more = threads.length - lines.length;
  return [...lines, ...(more > 0 ? [`- and ${more} older. Pass find to look for one.`] : [])].join("\n");
}

function threadLine(t: Listed & Pick<T3Thread, "checks">): string {
  const state = t.waiting ? "waiting for his answer" : t.status;
  const pr = t.pr ? `, PR #${t.pr.number} ${t.pr.state} ${t.pr.url}` : "";
  const checks = t.checks
    ? `, checks ${t.checks.passed} passed, ${t.checks.failed} failed, ${t.checks.pending} pending`
    : "";
  const line = t.line ? ` — ${t.line}` : "";
  return `- ${t.project} · ${t.id} "${t.title}": ${state}${pr}${pr ? checks : ""}, updated ${t.updatedAt}${line}`;
}

const HE_SAID_SHOWN = 6;

export function toldThreads(threads: T3Thread[], since: number): string {
  const lines = threads
    .flatMap((t) => (t.heSaid ?? []).filter((said) => said.at > since).map((said) => ({ ...said, thread: t })))
    .sort((a, b) => a.at - b.at)
    .slice(-HE_SAID_SHOWN)
    .map(({ thread, text }) => `- "${thread.title}" (${thread.id}): ${text}`);
  return lines.length
    ? `\n\nKausthubh dealt with your T3 threads himself. Don't repeat or contradict this:\n${lines.join("\n")}`
    : "";
}

export function pullRequestState(view: RawPullRequestView): Pick<T3Thread, "prHold"> & { state: string } {
  return {
    state: (view.state ?? "OPEN").toLowerCase(),
    ...(view.isDraft
      ? { prHold: "draft" as const }
      : view.mergeable === "CONFLICTING"
        ? { prHold: "conflicts" as const }
        : {}),
  };
}

type RawCheck = { __typename?: string; status?: string; conclusion?: string | null; state?: string };

export type RawPullRequestView = {
  title: string;
  headRefName: string;
  headRefOid?: string;
  baseRefName: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  statusCheckRollup?: RawCheck[] | null;
  state?: string;
  isDraft?: boolean;
  mergeable?: string;
};

const PASSED = new Set(["SUCCESS", "NEUTRAL", "SKIPPED"]);
const WAITING = new Set(["PENDING", "EXPECTED", "QUEUED", "IN_PROGRESS", "WAITING", "REQUESTED"]);

export function pullRequestFacts(pr: { url: string; number: number }, view: RawPullRequestView): PullRequestFacts {
  const checks = { passed: 0, failed: 0, pending: 0 };
  for (const check of view.statusCheckRollup ?? []) {
    const result =
      check.__typename === "StatusContext"
        ? check.state
        : check.status === "COMPLETED"
          ? check.conclusion
          : check.status;
    if (result && PASSED.has(result)) checks.passed++;
    else if (!result || WAITING.has(result)) checks.pending++;
    else checks.failed++;
  }
  return {
    repo: pr.url.match(/github\.com\/([^/]+\/[^/]+)\/pull\//)?.[1] ?? "",
    number: pr.number,
    title: view.title,
    url: pr.url,
    head: view.headRefName,
    ...(view.headRefOid && /^[a-f0-9]{40}$/.test(view.headRefOid) ? { headOid: view.headRefOid } : {}),
    base: view.baseRefName,
    additions: view.additions,
    deletions: view.deletions,
    files: view.changedFiles,
    checks,
  };
}
