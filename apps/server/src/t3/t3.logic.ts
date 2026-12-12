import type { PullRequestFacts, T3Thread } from "@chitti/core/protocol";

export type RawPullRequest = { url: string; number: number; state?: string };

export type RawThread = {
  threadId: string;
  title: string;
  status: string;
  model?: string;
  providerInstanceId?: string;
  pendingRequestCount?: number;
  pullRequests?: RawPullRequest[];
  linkedPullRequest?: RawPullRequest | null;
  worktreePath?: string | null;
  branch?: string | null;
  updatedAt: string;
};

export type RawMessage = { role: string; text: string };

export function lastJson(stdout: string): unknown {
  const line = stdout
    .split("\n")
    .map((l) => l.trim())
    .findLast((l) => l.startsWith("{") || l.startsWith("["));
  if (!line) throw new Error(`T3 printed no JSON: ${stdout.trim().split("\n").at(-1) ?? ""}`);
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
    title: raw.title,
    project,
    status: raw.status,
    waiting: raw.status === "waiting" || (raw.pendingRequestCount ?? 0) > 0,
    pr: pullRequestOf(raw),
    updatedAt: raw.updatedAt,
  };
}

const inProgress = (t: T3Thread) =>
  t.waiting || ["preparing", "queued", "starting", "running", "waiting"].includes(t.status);
export const stillActive = (t: T3Thread) => inProgress(t) || t.pr?.state === "open";

export function threadLine(t: Pick<T3Thread, "id" | "title" | "status" | "waiting" | "pr">): string {
  const state = t.waiting ? "waiting for an answer" : t.status;
  const pr = t.pr ? `, PR #${t.pr.number} ${t.pr.state} ${t.pr.url}` : "";
  return `- ${t.id} "${t.title}": ${state}${pr}`;
}

export function threadNews(before: T3Thread | undefined, after: T3Thread, lastReply: string | null): string | null {
  const name = `T3 thread "${after.title}" (${after.id}) in ${after.project}`;
  const reply = lastReply ? `\nIts last message:\n${lastReply.slice(0, 3000)}` : "";
  if (after.waiting && !before?.waiting)
    return `[T3] ${name} is waiting for an answer that only Kausthubh can give in T3 Code. Tell him what it's asking.${reply}`;
  if (after.pr && (after.pr.state !== before?.pr?.state || after.pr.url !== before?.pr?.url)) {
    if (after.pr.state === "merged") return `[T3] ${name}: PR #${after.pr.number} is merged. ${after.pr.url}`;
    if (after.pr.state === "closed") return `[T3] ${name}: PR #${after.pr.number} was closed without merging.`;
    if (!inProgress(after))
      return `[T3] ${name} opened PR #${after.pr.number} and finished its turn (${after.status}). ${after.pr.url}${reply}`;
    return `[T3] ${name} opened PR #${after.pr.number}: ${after.pr.url}. It's still working.`;
  }
  if (before && inProgress(before) && !inProgress(after))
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
