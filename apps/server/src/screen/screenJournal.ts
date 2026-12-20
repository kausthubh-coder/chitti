import type { Database } from "bun:sqlite";

export type ScreenSurface = "browser" | "computer";
export type ScreenReceipt = {
  id: string;
  surface: ScreenSurface;
  worker: string | null;
  at: number;
  total: number;
  attempted: number;
  returned: number;
  completed: number;
  changes: number;
  status: "ready" | "in_flight" | "complete" | "target_changed" | "unverified" | "tool_error" | "interrupted";
};

export function openScreenJournal(db: Database) {
  db.run(`CREATE TABLE IF NOT EXISTS screen_runs (
    bot_id TEXT NOT NULL, id TEXT PRIMARY KEY, receipt TEXT NOT NULL
  )`);
  db.run("CREATE INDEX IF NOT EXISTS screen_runs_bot ON screen_runs(bot_id)");
  const insert = db.prepare("INSERT INTO screen_runs(bot_id,id,receipt) VALUES(?,?,?)");
  const save = db.prepare("UPDATE screen_runs SET receipt=? WHERE bot_id=? AND id=?");
  const read = db.prepare<{ receipt: string }, [string, string]>(
    "SELECT receipt FROM screen_runs WHERE bot_id=? AND id=?",
  );
  const list = db.prepare<{ receipt: string }, [string]>(
    "SELECT receipt FROM screen_runs WHERE bot_id=? ORDER BY rowid DESC LIMIT 32",
  );
  const prune = db.prepare(`DELETE FROM screen_runs WHERE bot_id=?1 AND id NOT IN (SELECT value FROM json_each(?2))
    AND rowid NOT IN (SELECT rowid FROM screen_runs WHERE bot_id=?1
      ORDER BY (id IN (SELECT value FROM json_each(?2))) DESC, rowid DESC LIMIT 32)`);
  const clear = db.prepare("DELETE FROM screen_runs WHERE bot_id=?");
  const live = new Map<string, string>();
  const trim = (botId: string) => prune.run(botId, JSON.stringify([...live.keys()]));
  const receipt = (row: { receipt: string }): ScreenReceipt => {
    const value = JSON.parse(row.receipt) as ScreenReceipt;
    if (!live.has(value.id) && (value.status === "ready" || value.status === "in_flight")) value.status = "interrupted";
    return value;
  };
  return {
    start: db.transaction((botId: string, value: ScreenReceipt) => {
      insert.run(botId, value.id, JSON.stringify(value));
      live.set(value.id, botId);
      try {
        trim(botId);
      } catch (error) {
        live.delete(value.id);
        throw error;
      }
    }),
    save(botId: string, value: ScreenReceipt) {
      if (!live.has(value.id) || save.run(JSON.stringify(value), botId, value.id).changes !== 1)
        throw new Error("The screen run ended. Inspect the current state.");
      if (value.status !== "ready" && value.status !== "in_flight") {
        live.delete(value.id);
        if (live.size >= 31) trim(botId);
      }
    },
    clear(botId: string) {
      for (const [id, owner] of live) if (owner === botId) live.delete(id);
      clear.run(botId);
    },
    get(botId: string, id: string) {
      const row = read.get(botId, id);
      return row ? receipt(row) : null;
    },
    list(botId: string) {
      return list.all(botId).map(receipt);
    },
  };
}
