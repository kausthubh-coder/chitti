import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";

export type T3Turn = { start: number; end: number; tokens: number };

export function readT3Turns(path: string, from: number, driver: "codex" | null, now = Date.now()): T3Turn[] {
  if (!existsSync(path)) return [];
  let db: Database | null = null;
  try {
    db = new Database(`file:${path}?mode=ro`, { readonly: true });
    const rows = db
      .query<
        { started_at: string | null; completed_at: string | null; status: string; tokens: number | null },
        [string | null, string | null, string]
      >(
        `SELECT started_at, completed_at, status, json_extract(payload_json, '$.tokenUsage.usedTokens') AS tokens
         FROM orchestration_v2_projection_provider_turns
         WHERE (? IS NULL OR json_extract(payload_json, '$.nativeTurnRef.driver') = ?) AND started_at >= ?`,
      )
      .all(driver, driver, new Date(from).toISOString());
    return rows
      .filter((r) => r.started_at)
      .map((r) => ({
        start: Date.parse(r.started_at!),
        end: r.completed_at
          ? Date.parse(r.completed_at)
          : r.status === "running" || r.status === "inProgress"
            ? now
            : Date.parse(r.started_at!),
        tokens: r.tokens ?? 0,
      }));
  } catch {
    return [];
  } finally {
    db?.close();
  }
}
