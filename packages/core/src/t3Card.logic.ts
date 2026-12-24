import type { T3Thread } from "./protocol.ts";
import { agoLabel } from "./today.logic.ts";

export type ThreadTone = "busy" | "need" | "done" | "bad" | "stopped";

export type ThreadStage =
  | "running"
  | "queued"
  | "stopping"
  | "question"
  | "approval"
  | "waiting"
  | "plan"
  | "checking"
  | "failing"
  | "draft"
  | "conflicts"
  | "ready"
  | "merged"
  | "changes"
  | "failed"
  | "stopped"
  | "done";

export type ThreadAction = "stop" | "continue" | "build" | "merge";

export type ThreadCardView = {
  stage: ThreadStage;
  place: string;
  where: string;
  title: string;
  tone: ThreadTone;
  status: string;
  line: string;
  ago: string | null;
  progress: string | null;
  changes: { files: string; additions: number; deletions: number } | null;
  checks: { label: string; tone: "ok" | "bad" | "busy" } | null;
  pr: { label: string; url: string } | null;
  link: string | null;
  next: { action: ThreadAction; label: string } | null;
  canStop: boolean;
};

const ENDED_BADLY = ["failed", "interrupted", "cancelled", "rolled_back"];

export const threadInProgress = (t: T3Thread) =>
  t.waiting || ["preparing", "queued", "starting", "running", "waiting"].includes(t.status);

export function threadStage(t: T3Thread): ThreadStage {
  if (t.waiting) return t.ask?.kind ?? "waiting";
  if (threadInProgress(t)) {
    if (t.stopAskedAt !== undefined) return "stopping";
    return t.status === "queued" ? "queued" : "running";
  }
  if (t.pr?.state === "merged") return "merged";
  if (t.status === "failed") return "failed";
  if (ENDED_BADLY.includes(t.status)) return "stopped";
  if (t.planReady) return "plan";
  if (t.pr?.state === "open" && t.checks) {
    if (t.checks.failed) return "failing";
    if (t.prHold) return t.prHold;
    return t.checks.pending ? "checking" : "ready";
  }
  return t.changes?.files ? "changes" : "done";
}

const STAGES: Record<ThreadStage, { tone: ThreadTone; status: string; line: string }> = {
  running: { tone: "busy", status: "Running", line: "Working on it" },
  queued: { tone: "busy", status: "Queued", line: "Your message is next in line" },
  stopping: { tone: "busy", status: "Stopping", line: "Stopping now" },
  question: { tone: "need", status: "Question for you", line: "Needs your answer" },
  approval: { tone: "need", status: "Needs your OK", line: "Needs your answer" },
  waiting: { tone: "need", status: "Waiting on you", line: "Needs your answer" },
  plan: { tone: "need", status: "Plan ready", line: "Read the plan, then start it or ask for changes" },
  checking: { tone: "busy", status: "Checks running", line: "Waiting for the checks" },
  failing: { tone: "bad", status: "Checks failed", line: "The pull request's checks failed" },
  draft: { tone: "done", status: "Draft PR", line: "The pull request is still a draft" },
  conflicts: { tone: "bad", status: "Has conflicts", line: "The pull request conflicts with its base branch" },
  ready: { tone: "done", status: "Ready to merge", line: "The pull request is ready" },
  merged: { tone: "done", status: "Merged", line: "The pull request is merged" },
  changes: { tone: "done", status: "Changes ready", line: "Changes are ready to look at" },
  failed: { tone: "bad", status: "Failed", line: "Ended before finishing" },
  stopped: { tone: "stopped", status: "Stopped", line: "Ended before finishing" },
  done: { tone: "done", status: "Done", line: "Finished its turn" },
};

const NEXT: Partial<Record<ThreadStage, ThreadCardView["next"]>> = {
  plan: { action: "build", label: "Start building" },
  failing: { action: "continue", label: "Fix the checks" },
  conflicts: { action: "continue", label: "Fix the conflicts" },
  ready: { action: "merge", label: "Merge" },
  failed: { action: "continue", label: "Try again" },
  stopped: { action: "continue", label: "Continue" },
};

export function threadWhere({ project, machine }: Pick<T3Thread, "project" | "machine">): string {
  const on = theMachine(machine?.name ?? "Mac");
  if (project === NO_PROJECT) return on;
  return machine ? `${folderName(project)} on ${on}` : folderName(project);
}

export const threadPlace = (thread: Pick<T3Thread, "project" | "machine">) =>
  `${thread.project === NO_PROJECT ? "on" : "in"} ${threadWhere(thread)}`;

export function modelLabel(model: string): string {
  const claude = /^claude-([a-z]+)-(\d+)-(\d+)/.exec(model);
  if (claude) return `${claude[1]![0]!.toUpperCase()}${claude[1]!.slice(1)} ${claude[2]}.${claude[3]}`;
  const gpt = /^gpt-([\d.]+)(?:-([a-z]+))?/.exec(model);
  if (gpt) return `GPT-${gpt[1]}${gpt[2] ? ` ${gpt[2][0]!.toUpperCase()}${gpt[2].slice(1)}` : ""}`;
  return model;
}

export const folderName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

export const NO_PROJECT = "No project";

const KINDS_OF_MACHINE = ["Mac", "laptop", "desktop", "server", "Mac mini", "Mac Studio"];

export const theMachine = (name: string) => (KINDS_OF_MACHINE.includes(name) ? `the ${name}` : name);

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

function checksOf(t: T3Thread): ThreadCardView["checks"] {
  if (t.pr?.state !== "open" || !t.checks) return null;
  const { passed, failed, pending } = t.checks;
  if (failed) return { label: `${plural(failed, "check")} failed`, tone: "bad" };
  if (pending) return { label: `${passed} of ${plural(passed + pending, "check")} passed`, tone: "busy" };
  return passed ? { label: `${plural(passed, "check")} passed`, tone: "ok" } : { label: "No checks", tone: "ok" };
}

export function threadCard(t: T3Thread, now: number): ThreadCardView {
  const stage = threadStage(t);
  const { tone, status, line: fallback } = STAGES[stage];
  const line =
    stage === "stopping"
      ? fallback
      : stage === "question" || stage === "approval"
        ? (t.ask?.text ?? fallback)
        : stage === "failed"
          ? (t.error ?? t.line ?? fallback)
          : (t.line ?? (stage === "done" && t.pr ? `Opened PR #${t.pr.number}` : fallback));
  const updated = Date.parse(t.updatedAt);
  const latest =
    t.lineAt !== undefined
      ? `Last reply ${agoLabel(t.lineAt, now)}`
      : Number.isNaN(updated)
        ? null
        : `Updated ${agoLabel(updated, now)}`;
  const ago = t.away
    ? [`T3 Code on ${theMachine(t.machine?.name ?? "Mac")} isn't answering`, latest].filter(Boolean).join(" · ")
    : latest;
  return {
    stage,
    place: `${t.project === NO_PROJECT ? "Working" : "Coding"} ${threadPlace(t)}`,
    where: threadWhere(t),
    title: t.title,
    tone,
    status,
    line,
    ago,
    progress:
      t.progress?.total && threadInProgress(t)
        ? `${t.progress.done} of ${plural(t.progress.total, "step")} done`
        : null,
    changes: t.changes?.files
      ? {
          files: plural(t.changes.files, "file"),
          additions: t.changes.additions,
          deletions: t.changes.deletions,
        }
      : null,
    checks: checksOf(t),
    pr: t.pr ? { label: `PR #${t.pr.number} ${t.pr.state}`, url: t.pr.url } : null,
    link: t.link?.startsWith("https://") ? t.link : null,
    next: NEXT[stage] ?? null,
    canStop: threadInProgress(t) && stage !== "stopping",
  };
}

export function threadAskLabel(title: string, botName: string): string {
  return `${title} asked ${botName}`;
}
