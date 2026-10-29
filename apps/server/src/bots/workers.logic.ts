import type { HarnessName } from "@chitti/core/protocol";

export const WORKER_KINDS = ["sol", "opus"] as const;

export type WorkerKind = (typeof WORKER_KINDS)[number];

export const MAX_WORKERS = 3;

export const MAIN_WORKER = "sol";

export const WORKER_HARNESS: Record<WorkerKind, HarnessName> = { sol: "codex", opus: "claude" };

const WORKER_NAME = /^(sol|opus)(?:-([2-9]))?$/;

export function workerKind(name: string): WorkerKind | null {
  const match = WORKER_NAME.exec(name);
  return match ? (match[1] as WorkerKind) : null;
}

export function workerLabel(name: string): string {
  const match = WORKER_NAME.exec(name);
  if (!match) return name;
  const base = match[1] === "sol" ? "Sol" : "Opus worker";
  return match[2] ? `${base} ${match[2]}` : base;
}

export const workerTag = (name: string) => `[${workerLabel(name)}]`;

export function freeWorker(kind: WorkerKind, running: readonly string[]): string | null {
  if (running.length >= MAX_WORKERS) return null;
  for (let n = 1; n <= MAX_WORKERS; n++) {
    const name = n === 1 ? kind : `${kind}-${n}`;
    if (!running.includes(name)) return name;
  }
  return null;
}
