import { Database } from "bun:sqlite";
import type { Sessions, Told } from "./session.logic.ts";

export function openSessions(path: string): Sessions & { close: () => void } {
  const db = new Database(path, { create: true, strict: true });
  db.run("PRAGMA journal_mode = WAL");
  db.run(`CREATE TABLE IF NOT EXISTS told (
    session TEXT PRIMARY KEY,
    botId TEXT NOT NULL,
    thread TEXT NOT NULL,
    standing TEXT NOT NULL,
    role TEXT NOT NULL,
    seq INTEGER NOT NULL,
    at INTEGER NOT NULL
  )`);
  db.run("CREATE INDEX IF NOT EXISTS told_thread ON told(botId, thread, at)");
  const told = db.prepare<Told, [string]>("SELECT * FROM told WHERE session = ?");
  const last = db.prepare<Told, [string, string]>(
    "SELECT * FROM told WHERE botId = ? AND thread = ? ORDER BY at DESC, rowid DESC LIMIT 1",
  );
  const tell = db.prepare(
    "INSERT OR REPLACE INTO told VALUES ($session, $botId, $thread, $standing, $role, $seq, $at)",
  );
  const forget = db.prepare("DELETE FROM told WHERE botId = ?");
  return {
    told: (session) => told.get(session),
    last: (botId, thread) => last.get(botId, thread),
    tell: (row) => void tell.run(row),
    forget: (botId) => void forget.run(botId),
    close: () => db.close(true),
  };
}
