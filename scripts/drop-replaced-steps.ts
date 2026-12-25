import { Database } from "bun:sqlite";
import { existsSync, linkSync, renameSync, rmSync, statSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { openEventLog, replacesEarlierLists } from "../apps/server/src/events/eventLog.ts";
import { inUse } from "./import-memory.ts";

const UNSAVED = ["-wal", "-journal"];

function restartedState(path: string) {
  const log = openEventLog(path);
  try {
    return log.state();
  } finally {
    log.close();
  }
}

function joinSidecars(path: string) {
  const db = new Database(path);
  try {
    const { journal_mode } = db.query<{ journal_mode: string }, []>("PRAGMA journal_mode = DELETE").get()!;
    if (journal_mode !== "delete") throw new Error("Something else has that log open. Nothing changed.");
  } finally {
    db.close();
  }
}

function dropFrom(path: string) {
  const db = new Database(path, { strict: true });
  try {
    const lists = db.query<{ seq: number; payload: string }, []>(
      "SELECT seq, payload FROM events WHERE type = 'steps.updated' ORDER BY seq DESC",
    );
    const replacedItems = new Set<string>();
    const replaced: number[] = [];
    for (const { seq, payload } of lists.iterate()) {
      const list = JSON.parse(payload);
      if (replacedItems.has(list.itemId)) replaced.push(seq);
      else if (replacesEarlierLists(list)) replacedItems.add(list.itemId);
    }
    const drop = db.prepare("DELETE FROM events WHERE type = 'steps.updated' AND seq = ?");
    db.transaction(() => {
      for (const seq of replaced) drop.run(seq);
    })();
    db.run("VACUUM");
    return replaced.length;
  } finally {
    db.close(true);
  }
}

export function dropReplacedSteps(path: string, stamp: string) {
  if (!existsSync(path)) throw new Error(`No event log at ${path}.`);
  if (inUse(path)) throw new Error("Chitti is running on that log. Stop it first.");
  const backup = `${path}.before-step-lists-${stamp}`;
  const smaller = `${path}.smaller-${stamp}`;
  if (existsSync(backup) || existsSync(smaller)) throw new Error(`${backup} or ${smaller} is already there.`);
  const before = restartedState(path);
  joinSidecars(path);
  const read = statSync(path);
  const untouched = () =>
    statSync(path).mtimeMs === read.mtimeMs && !UNSAVED.some((suffix) => existsSync(path + suffix));
  try {
    const source = new Database(path);
    source.run("VACUUM INTO ?", [smaller]);
    source.close(true);
    const dropped = dropFrom(smaller);
    if (!isDeepStrictEqual(restartedState(smaller), before))
      throw new Error("The smaller log restarts in another state. Nothing changed.");
    joinSidecars(smaller);
    if (!untouched()) throw new Error("Something else used that log meanwhile. Nothing changed.");
    linkSync(path, backup);
    renameSync(smaller, path);
    return { dropped, bytesBefore: read.size, bytesAfter: statSync(path).size, backup };
  } finally {
    for (const suffix of ["", "-shm", ...UNSAVED]) rmSync(smaller + suffix, { force: true });
  }
}

if (import.meta.main) {
  const path = Bun.argv[2];
  if (!path) throw new Error("Usage: bun scripts/drop-replaced-steps.ts <events.sqlite>");
  const { dropped, bytesBefore, bytesAfter, backup } = dropReplacedSteps(
    path,
    new Date().toISOString().replace(/\D/g, "").slice(0, 14),
  );
  const mb = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;
  console.log(`Dropped ${dropped} replaced step lists: ${mb(bytesBefore)} is now ${mb(bytesAfter)}.`);
  console.log(`The log as it was: ${backup}. To put it back, stop Chitti and move it over ${path}.`);
}
