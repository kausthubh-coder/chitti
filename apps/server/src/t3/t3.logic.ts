import { plainLine } from "@chitti/core/markdown.logic";
import type { PullRequestFacts, T3Thread } from "@chitti/core/protocol";
import { threadInProgress } from "@chitti/core/t3Card.logic";
import { z } from "zod";
import { looksLikeKey } from "../cto/cto.logic.ts";

const rawPullRequest = z.object({ url: z.string(), number: z.number(), state: z.string().nullish() });
export const rawThread = z.object({
  threadId: z.string().min(1),
  title: z.string(),
  status: z.string().min(1),
  model: z.string().optional(),
  projectId: z.string().optional(),
  parentThreadId: z.string().nullish(),
  relationshipToParent: z.string().nullish(),
  blockedOnThreadWait: z.boolean().nullish(),
  pendingBackgroundTasks: z.array(z.object({ kind: z.string(), childThreadId: z.string().nullish() })).nullish(),
  providerInstanceId: z.string().optional(),
  pendingRequestCount: z.number().optional(),
  pullRequests: z.array(rawPullRequest).nullish(),
  linkedPullRequest: rawPullRequest.nullish(),
  worktreePath: z.string().nullish(),
  link: z.string().nullish(),
  branch: z.string().nullish(),
  latestRunId: z.string().nullish(),
  activeRunId: z.string().nullish(),
  updatedAt: z.string().min(1),
});
type RawThread = z.infer<typeof rawThread>;

export const threadView = z.object({
  thread: rawThread,
  messages: z.array(z.object({ role: z.string(), text: z.string(), runId: z.string().nullish() })),
});

export function currentReply({ thread, messages }: z.infer<typeof threadView>): string | null {
  const last = messages.at(-1);
  if (last?.role !== "assistant" || !last.text.trim()) return null;
  const run = thread.activeRunId ?? thread.latestRunId;
  if (run && last.runId && last.runId !== run) return null;
  return looksLikeKey(last.text) ? "[private reply hidden]" : last.text.trim();
}

export function lastJson(stdout: string): unknown {
  const line = stdout
    .split("\n")
    .map((l) => l.trim())
    .findLast((l) => l.startsWith("{") || l.startsWith("["));
  if (!line) throw new Error("T3 printed no JSON.");
  return JSON.parse(line);
}

export function pullRequestOf(raw: RawThread): T3Thread["pr"] {
  const pr = raw.pullRequests?.at(-1) ?? raw.linkedPullRequest ?? null;
  return pr ? { url: pr.url, number: pr.number, state: pr.state ?? "open" } : null;
}

export function toThread(raw: RawThread, botId: string, project: string): T3Thread {
  return {
    id: raw.threadId,
    botId,
    title: looksLikeKey(raw.title) ? "[private title hidden]" : raw.title,
    project,
    status: raw.status,
    waiting: raw.status === "waiting" || (raw.pendingRequestCount ?? 0) > 0,
    pr: pullRequestOf(raw),
    updatedAt: raw.updatedAt,
    ...(raw.model ? { model: raw.model } : {}),
    ...(raw.worktreePath ? { worktree: raw.worktreePath.split("/").filter(Boolean).at(-1) } : {}),
    ...(raw.link?.startsWith("https://") ? { link: raw.link } : {}),
  };
}

export function replyLine(reply: string | null): string | undefined {
  if (!reply) return undefined;
  const line = plainLine(reply);
  if (!line) return undefined;
  return line.length > 140 ? `${line.slice(0, 139)}…` : line;
}

export const stillActive = (t: T3Thread) => threadInProgress(t) || t.pr?.state === "open";

export function threadLine(t: T3Thread, branch?: string | null): string {
  const state = t.waiting ? "waiting for an answer" : t.status;
  const pr = t.pr ? `, PR #${t.pr.number} ${t.pr.state} ${t.pr.url}` : "";
  return `- ${t.project} · ${t.id} "${t.title}": ${state}${pr}${branch ? `, branch ${branch}` : ""}, updated ${t.updatedAt}`;
}

export function threadNews(before: T3Thread | undefined, after: T3Thread, lastReply: string | null): string | null {
  const name = `T3 thread "${after.title}" (${after.id}) in ${after.project}`;
  const reply = lastReply ? `\nIts last message:\n${lastReply.slice(0, 3000)}` : "";
  if (after.waiting && !before?.waiting)
    return `[T3] ${name} needs an answer in T3 Code.${reply || " The CLI did not include the question. Ask Kausthubh to open this thread."}`;
  if (
    before &&
    before.status !== after.status &&
    ["failed", "interrupted", "cancelled", "rolled_back"].includes(after.status)
  )
    return `[T3] ${name} stopped (${after.status}).${after.pr ? ` PR #${after.pr.number} is ${after.pr.state}: ${after.pr.url}.` : ""}${reply || " No current reply. Check the thread before retrying."}`;
  if (after.pr && (after.pr.state !== before?.pr?.state || after.pr.url !== before?.pr?.url)) {
    if (after.pr.state === "merged") return `[T3] ${name}: PR #${after.pr.number} is merged. ${after.pr.url}`;
    if (after.pr.state === "closed") return `[T3] ${name}: PR #${after.pr.number} was closed without merging.`;
    if (!threadInProgress(after))
      return `[T3] ${name} opened PR #${after.pr.number} and finished its turn (${after.status}). ${after.pr.url}${reply}`;
    return `[T3] ${name} opened PR #${after.pr.number}: ${after.pr.url}. It's still working.`;
  }
  if (before && threadInProgress(before) && !threadInProgress(after))
    return `[T3] ${name} finished its turn: ${after.status}.${after.pr ? ` PR #${after.pr.number} is ${after.pr.state}: ${after.pr.url}.` : ""}${reply}`;
  return null;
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
