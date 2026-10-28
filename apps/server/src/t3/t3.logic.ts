import type { T3Thread } from "@chitti/core/protocol";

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
    waiting: (raw.pendingRequestCount ?? 0) > 0,
    pr: pullRequestOf(raw),
    updatedAt: raw.updatedAt,
  };
}

export const stillActive = (t: T3Thread) => t.status === "running" || t.waiting || t.pr?.state === "open";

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
  if (after.pr && after.pr.state !== before?.pr?.state) {
    if (after.pr.state === "merged") return `[T3] ${name}: PR #${after.pr.number} is merged. ${after.pr.url}`;
    if (after.pr.state === "closed") return `[T3] ${name}: PR #${after.pr.number} was closed without merging.`;
    if (!before?.pr && after.status !== "running")
      return `[T3] ${name} opened PR #${after.pr.number} and finished its turn (${after.status}). ${after.pr.url}${reply}`;
    if (!before?.pr) return `[T3] ${name} opened PR #${after.pr.number}: ${after.pr.url}. It's still working.`;
  }
  if (before?.status === "running" && after.status !== "running")
    return `[T3] ${name} finished its turn: ${after.status}.${after.pr ? ` PR #${after.pr.number} is ${after.pr.state}: ${after.pr.url}.` : ""}${reply}`;
  return null;
}
