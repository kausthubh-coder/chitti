import type { T3Thread } from "./protocol.ts";
import { agoLabel } from "./today.logic.ts";

export type ThreadTone = "busy" | "need" | "done" | "stopped";

export type ThreadCardView = {
  project: string;
  title: string;
  tone: ThreadTone;
  status: string;
  line: string;
  meta: string[];
  pr: { label: string; url: string } | null;
  link: string | null;
  canStop: boolean;
};

const ENDED_BADLY = ["failed", "interrupted", "cancelled", "rolled_back"];

export const threadInProgress = (t: T3Thread) =>
  t.waiting || ["preparing", "queued", "starting", "running", "waiting"].includes(t.status);

export function modelLabel(model: string): string {
  const claude = /^claude-([a-z]+)-(\d+)-(\d+)/.exec(model);
  if (claude) return `${claude[1]![0]!.toUpperCase()}${claude[1]!.slice(1)} ${claude[2]}.${claude[3]}`;
  const gpt = /^gpt-([\d.]+)(?:-([a-z]+))?/.exec(model);
  if (gpt) return `GPT-${gpt[1]}${gpt[2] ? ` ${gpt[2][0]!.toUpperCase()}${gpt[2].slice(1)}` : ""}`;
  return model;
}

export const projectName = (project: string) => project.split("/").filter(Boolean).at(-1) ?? project;

export function threadCard(t: T3Thread, now: number): ThreadCardView {
  const running = threadInProgress(t);
  const stopping = running && t.stopAskedAt !== undefined;
  const failed = ENDED_BADLY.includes(t.status);
  const tone: ThreadTone = t.waiting ? "need" : running ? "busy" : failed ? "stopped" : "done";
  const status = t.waiting
    ? "Waiting on you"
    : stopping
      ? "Stopping"
      : t.status === "queued"
        ? "Queued"
        : running
          ? "Running"
          : t.status === "failed"
            ? "Failed"
            : failed
              ? "Stopped"
              : "Done";
  const fallback = t.waiting
    ? "Needs your answer"
    : stopping
      ? "Asked to stop after this turn"
      : t.status === "queued"
        ? "Your message is next in line"
        : running
          ? "Working on it"
          : failed
            ? "Ended before finishing"
            : t.pr
              ? `Opened PR #${t.pr.number}`
              : "Finished its turn";
  const updated = Date.parse(t.updatedAt);
  const meta = [
    t.lineAt !== undefined
      ? `Last reply ${agoLabel(t.lineAt, now)}`
      : Number.isNaN(updated)
        ? null
        : `Updated ${agoLabel(updated, now)}`,
    t.model ? modelLabel(t.model) : null,
    t.worktree ? `worktree ${t.worktree}` : null,
  ].filter((part): part is string => part !== null);
  return {
    project: projectName(t.project),
    title: t.title,
    tone,
    status,
    line: stopping ? fallback : (t.line ?? fallback),
    meta,
    pr: t.pr ? { label: `PR #${t.pr.number} ${t.pr.state}`, url: t.pr.url } : null,
    link: t.link?.startsWith("https://") ? t.link : null,
    canStop: running && !stopping,
  };
}

export function threadAskLabel(title: string, botName: string): string {
  return `${title} asked ${botName}`;
}
