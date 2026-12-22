import { Database } from "bun:sqlite";
import type { TimingReport, TimingRoute } from "@chitti/core/protocol";
import { z } from "zod";
import type { Limits } from "../harness/harness.ts";
import type { Sample } from "./attribution.logic.ts";
import { DAY_MS, type RecordedTiming, summarizeTimings } from "./timings.logic.ts";

export const ScreenOutcome = z.enum([
  "ok",
  "script-error",
  "timed-out",
  "no-browser",
  "taken-over",
  "refused",
  "cancelled",
]);
export type ScreenOutcome = z.infer<typeof ScreenOutcome>;
export type ScreenCall = { botId: string; surface: string; tool: string; outcome: ScreenOutcome; ms: number };

export type Ledger = ReturnType<typeof openLedger>;

type Row = { rowid: number; at: number; used_percent: number; resets_at: number | null; last_seen: number | null };

export function openLedger(path: string, changed?: () => void) {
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
  db.run(`CREATE TABLE IF NOT EXISTS harness_availability (
    harness TEXT PRIMARY KEY,
    limits TEXT,
    unavailable_until INTEGER
  )`);
  const readAvailability = db.prepare<{ limits: string | null; unavailable_until: number | null }, [string]>(
    "SELECT limits, unavailable_until FROM harness_availability WHERE harness = ?",
  );
  const writeAvailability = db.prepare("INSERT OR REPLACE INTO harness_availability VALUES (?, ?, ?)");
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
  db.run(`CREATE TABLE IF NOT EXISTS timings (
    id TEXT NOT NULL,
    at INTEGER NOT NULL,
    client TEXT NOT NULL,
    route TEXT NOT NULL,
    span TEXT NOT NULL,
    ms REAL NOT NULL,
    PRIMARY KEY (id, span)
  )`);
  db.run("CREATE INDEX IF NOT EXISTS timings_at ON timings(at)");
  const insertTiming = db.prepare("INSERT OR IGNORE INTO timings VALUES (?, ?, ?, ?, ?, ?)");
  const recentTimings = db.prepare<RecordedTiming, [number, number]>(
    "SELECT at, client, route, span, ms FROM timings WHERE at BETWEEN ? AND ?",
  );
  db.run(`CREATE TABLE IF NOT EXISTS screen_calls (
    at INTEGER NOT NULL,
    bot_id TEXT NOT NULL,
    surface TEXT NOT NULL,
    tool TEXT NOT NULL,
    outcome TEXT NOT NULL,
    ms INTEGER NOT NULL
  )`);
  const insertScreenCall = db.prepare("INSERT INTO screen_calls VALUES (?, ?, ?, ?, ?, ?)");
  const pruneTimings = db.prepare("DELETE FROM timings WHERE at < ?");
  let prunedAt = 0;
  const addTimings = db.transaction((report: TimingReport, route: TimingRoute, now: number) => {
    if (now - prunedAt >= DAY_MS) {
      pruneTimings.run(now - 7 * DAY_MS);
      prunedAt = now;
    }
    for (const sample of report.samples) insertTiming.run(report.id, now, report.client, route, sample.span, sample.ms);
  });

  return {
    availability(subscription: string): { limits: Limits | null; until: number | null } | null {
      const row = readAvailability.get(subscription);
      return (
        row && {
          limits: row.limits ? (JSON.parse(row.limits) as Limits) : null,
          until: row.unavailable_until,
        }
      );
    },
    saveAvailability(subscription: string, limits: Limits | null, until: number | null) {
      writeAvailability.run(subscription, limits ? JSON.stringify(limits) : null, until);
      changed?.();
    },
    record(subscription: string, limits: Limits) {
      for (const w of limits.windows) {
        const prev = last.get(subscription, w.id);
        if (prev && prev.used_percent === w.usedPercent && prev.resets_at === w.resetsAt) {
          if (limits.at > (prev.last_seen ?? prev.at)) touch.run(limits.at, prev.rowid);
          continue;
        }
        insert.run(limits.at, subscription, w.id, w.label, w.usedPercent, w.resetsAt, limits.at);
      }
      if (limits.windows.length) changed?.();
    },
    samples(subscription: string, window: string, from = 0): Sample[] {
      return since
        .all(subscription, window, from)
        .map((r) => ({ at: r.at, lastSeen: r.last_seen ?? r.at, usedPercent: r.used_percent, resetsAt: r.resets_at }));
    },
    addTimings(report: TimingReport, route: TimingRoute, now = Date.now()) {
      addTimings(report, route, now);
      changed?.();
    },
    addScreenCall({ botId, surface, tool, outcome, ms }: ScreenCall) {
      insertScreenCall.run(Date.now(), botId, surface, tool, outcome, ms);
    },
    timings: (now: number) => summarizeTimings(recentTimings.all(now - 7 * DAY_MS, now), now),
    close: () => db.close(true),
  };
}
