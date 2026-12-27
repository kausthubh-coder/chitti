import { andList } from "@chitti/core/chat.logic";
import { type HarnessName, WorkerModel } from "@chitti/core/protocol";

export const WORKER_KINDS = WorkerModel.options;

export type WorkerKind = (typeof WORKER_KINDS)[number];

export const MAX_BOT_HELPERS = 4;
export const MAX_HELPERS = 8;

export const MAIN_WORKER = "sol";
export const MANAGER_THREAD = "manager";

export const WORKER_HARNESS: Record<WorkerKind, HarnessName> = { sol: "codex", opus: "claude", astra: "codex" };

export const WORKER_NAME = /^(sol|opus|astra)(?:-([2-9]|[1-9]\d+))?$/;

export function workerKind(name: string): WorkerKind | null {
  const match = WORKER_NAME.exec(name);
  return match ? (match[1] as WorkerKind) : null;
}

export function workerLabel(name: string): string {
  const match = WORKER_NAME.exec(name);
  if (!match) return name;
  const base = match[1] === "sol" ? "Sol" : match[1] === "astra" ? "Astra worker" : "Opus worker";
  return match[2] ? `${base} ${match[2]}` : base;
}

export const workerTag = (name: string) => `[${workerLabel(name)}]`;

export function freeWorker(
  kind: WorkerKind,
  running: readonly string[],
  named: string | null = null,
  reserved: ReadonlySet<string> = new Set(),
): string {
  if (named) return named;
  const taken = new Set(running);
  for (let n = 1; ; n++) {
    const name = n === 1 ? kind : `${kind}-${n}`;
    if (!taken.has(name) && !reserved.has(name)) return name;
  }
}

export function helpersFull(
  mine: readonly { name: string; reportsHere: boolean }[],
  others: readonly { bot: string; helpers: number }[],
): string | null {
  const total = others.reduce((sum, { helpers }) => sum + helpers, mine.length);
  if (mine.length < MAX_BOT_HELPERS && total < MAX_HELPERS) return null;
  const names = mine.map(({ name }) => name);
  const who =
    mine.length >= MAX_BOT_HELPERS
      ? `You already have ${mine.length} helpers running (${andList(names)}), and one bot can have ${MAX_BOT_HELPERS} at once.`
      : `Chitti can run ${MAX_HELPERS} helpers at once, and ${total} are running: ${andList([
          ...(names.length ? [`${names.length} of yours (${andList(names)})`] : []),
          ...others.map(({ bot, helpers }) => `${helpers} for ${bot}`),
        ])}.`;
  const next = mine.some(({ reportsHere }) => reportsHere)
    ? "Do this job yourself, or keep it and hand it off after your next report. Don't try again before then."
    : "Do this job yourself. No helper report is coming to this conversation, so don't wait for one.";
  return `No new work started. ${who} ${next}`;
}

export function pageOf(address: string): string | null {
  const url = URL.parse(address);
  if (!url || !/^https?:$/.test(url.protocol)) return null;
  const path = url.pathname.replace(/\/+$/, "");
  return path || url.search ? `${url.host}${path}${url.search}` : null;
}

export function pagesIn(brief: string): string[] {
  const found = brief.match(/https?:\/\/[^\s<>"'`)\]]+/g) ?? [];
  return [...new Set(found.flatMap((address) => pageOf(address.replace(/[.,;:!?]+$/, "")) ?? []))];
}
