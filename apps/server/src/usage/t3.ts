import { Database } from "bun:sqlite";
import { existsSync, watch } from "node:fs";
import { basename, dirname } from "node:path";
import { Worker } from "node:worker_threads";

export function watchT3Usage(path: string, changed: () => void) {
  const file = basename(path);
  try {
    const watcher = watch(dirname(path), { persistent: false }, (_, name) => {
      if (name === file || name === `${file}-wal`) changed();
    });
    watcher.on("error", () => watcher.close());
    return () => watcher.close();
  } catch {
    return () => {};
  }
}

export type T3Question = { codexFrom: number | null; daysFrom: number; days: number; now: number };
export type T3Usage = { codexTurns: { start: number; end: number }[]; tokensByDay: number[] };

const DAY = 86_400_000;
const noUsage = (days: number): T3Usage => ({ codexTurns: [], tokensByDay: Array.from({ length: days }, () => 0) });

export function openT3Usage(path: string) {
  let worker: Worker | null = null;
  let waiting: { days: number; resolve: (usage: T3Usage) => void }[] = [];

  const stop = () => {
    void worker?.terminate();
    worker = null;
    const unanswered = waiting;
    waiting = [];
    for (const { days, resolve } of unanswered) resolve(noUsage(days));
  };
  const start = () => {
    const started = new Worker(new URL("./t3Worker.ts", import.meta.url), { workerData: path });
    started.unref();
    started.on("message", (usage: T3Usage) => {
      if (worker === started) waiting.shift()?.resolve(usage);
    });
    started.on("error", () => {
      if (worker === started) stop();
    });
    return started;
  };

  return {
    read(question: T3Question): Promise<T3Usage> {
      if (!path) return Promise.resolve(noUsage(question.days));
      return new Promise((resolve) => {
        worker ??= start();
        waiting.push({ days: question.days, resolve });
        worker.postMessage(question);
      });
    },
    close: stop,
  };
}

export function readT3Usage(path: string, { codexFrom, daysFrom, days, now }: T3Question): T3Usage {
  const usage = noUsage(days);
  if (!existsSync(path)) return usage;
  let db: Database | null = null;
  try {
    db = new Database(`file:${path}?mode=ro`, { readonly: true });
    const from = new Date(Math.min(daysFrom, codexFrom ?? daysFrom)).toISOString();
    const codexSince = codexFrom === null ? null : new Date(codexFrom).toISOString();
    const turns = db
      .query<
        {
          started_at: string;
          completed_at: string | null;
          status: string;
          tokens: number | null;
          driver: string | null;
        },
        [string]
      >(
        `SELECT started_at, completed_at, status,
           json_extract(payload_json, '$.tokenUsage.usedTokens') AS tokens,
           json_extract(payload_json, '$.nativeTurnRef.driver') AS driver
         FROM orchestration_v2_projection_provider_turns
         WHERE started_at >= ?`,
      )
      .all(from);
    for (const turn of turns) {
      const start = Date.parse(turn.started_at);
      const running = turn.status === "running" || turn.status === "inProgress";
      if (turn.driver === "codex" && codexSince !== null && turn.started_at >= codexSince)
        usage.codexTurns.push({
          start,
          end: turn.completed_at ? Date.parse(turn.completed_at) : running ? now : start,
        });
      const day = Math.floor((start - daysFrom) / DAY);
      if (day >= 0 && day < days) usage.tokensByDay[day]! += turn.tokens ?? 0;
    }
    return usage;
  } catch {
    return noUsage(days);
  } finally {
    db?.close();
  }
}
