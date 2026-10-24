import { Database } from "bun:sqlite";
import type { HarnessName } from "@chitti/core/protocol";
import type { Limits } from "../harness/harness.ts";
import type { Sample } from "./attribution.logic.ts";

export type Ledger = ReturnType<typeof openLedger>;

type Row = { rowid: number; at: number; used_percent: number; resets_at: number | null; last_seen: number | null };

export function openLedger(path: string) {
  const db = new Database(path, { create: true, strict: true });
  db.run("PRAGMA journal_mode = WAL");
  db.run(`CREATE TABLE IF NOT EXISTS samples (
    at INTEGER NOT NULL,
    harness TEXT NOT NULL,
    window TEXT NOT NULL,
    label TEXT NOT NULL,
    used_percent REAL NOT NULL,
    resets_at INTEGER,
    last_seen INTEGER
  )`);
  db.run("CREATE INDEX IF NOT EXISTS samples_window ON samples(harness, window, at)");
  const insert = db.prepare(
    "INSERT INTO samples (at, harness, window, label, used_percent, resets_at, last_seen) VALUES (?, ?, ?, ?, ?, ?, ?)",
  );
  const last = db.prepare<Row, [string, string]>(
    "SELECT rowid, at, used_percent, resets_at, last_seen FROM samples WHERE harness = ? AND window = ? ORDER BY at DESC LIMIT 1",
  );
  const touch = db.prepare("UPDATE samples SET last_seen = ? WHERE rowid = ?");
  const since = db.prepare<Row, [string, string, number]>(
    "SELECT rowid, at, used_percent, resets_at, last_seen FROM samples WHERE harness = ? AND window = ? AND at >= ? ORDER BY at",
  );

  return {
    record(limits: Limits) {
      for (const w of limits.windows) {
        const prev = last.get(limits.harness, w.id);
        if (prev && prev.used_percent === w.usedPercent && prev.resets_at === w.resetsAt) {
          if (limits.at > (prev.last_seen ?? prev.at)) touch.run(limits.at, prev.rowid);
          continue;
        }
        insert.run(limits.at, limits.harness, w.id, w.label, w.usedPercent, w.resetsAt, limits.at);
      }
    },
    samples(harness: HarnessName, window: string, from = 0): Sample[] {
      return since
        .all(harness, window, from)
        .map((r) => ({ at: r.at, lastSeen: r.last_seen ?? r.at, usedPercent: r.used_percent, resetsAt: r.resets_at }));
    },
    close: () => db.close(),
  };
}
