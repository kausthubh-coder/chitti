import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createChitti } from "../app.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";

const MIN = 60_000;
const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

type Turn = { id: string; driver: string; status: string; start: number; end: number | null; tokens: number };

function madeUpT3(path: string) {
  const db = new Database(path, { create: true });
  db.run("PRAGMA journal_mode = WAL");
  db.run(`CREATE TABLE orchestration_v2_projection_provider_turns (
    provider_turn_id TEXT PRIMARY KEY, status TEXT NOT NULL, started_at TEXT, completed_at TEXT, payload_json TEXT NOT NULL
  )`);
  return {
    save(turn: Turn) {
      db.query(
        `INSERT INTO orchestration_v2_projection_provider_turns VALUES (?, ?, ?, ?, ?)
         ON CONFLICT DO UPDATE SET status = excluded.status, completed_at = excluded.completed_at, payload_json = excluded.payload_json`,
      ).run(
        turn.id,
        turn.status,
        new Date(turn.start).toISOString(),
        turn.end === null ? null : new Date(turn.end).toISOString(),
        JSON.stringify({ nativeTurnRef: { driver: turn.driver }, tokenUsage: { usedTokens: turn.tokens } }),
      );
    },
    fill(rows: number, at: number) {
      db.query(
        `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
         INSERT INTO orchestration_v2_projection_provider_turns
         SELECT 'old-' || i, 'completed', ?, ?, json_object('nativeTurnRef', json_object('driver', 'claudeAgent'),
           'tokenUsage', json_object('usedTokens', 1), 'text', printf('%.200c', 'x')) FROM n`,
      ).run(rows, new Date(at).toISOString(), new Date(at).toISOString());
    },
    close: () => db.close(true),
  };
}

async function boot() {
  const home = mkdtempSync(join(tmpdir(), "chitti-t3-usage-"));
  cleanup.push(() => rmSync(home, { recursive: true, force: true }));
  const now = Date.now();
  const limits = (at: number, usedPercent: number) => ({
    harness: "codex" as const,
    at,
    blocked: false,
    windows: [{ id: "primary", label: "weekly", usedPercent, resetsAt: now + 86_400_000 }],
  });
  const codex = new FakeHarness("codex", 5, 0);
  codex.limitsValue = limits(now, 15);
  const t3Db = join(home, "statev2.sqlite");
  const chitti = createChitti({
    home,
    harnesses: { claude: new FakeHarness("claude", 5, 0), codex },
    toolsBaseUrl: "http://127.0.0.1:1",
    t3Db,
  });
  let open = true;
  const close = async () => {
    if (open) await chitti.close();
    open = false;
  };
  cleanup.push(close);
  chitti.ledger.record("codex", limits(now - 60 * MIN, 10));
  await chitti.runner.refreshLimits();
  const usage = async () => {
    const view = await chitti.usage();
    return { parts: view.codex.share?.parts, tokens: view.heat.reduce((sum, tokens) => sum + tokens, 0) };
  };
  return { chitti, close, now, t3Db, usage };
}

test("Usage follows T3's turns as they run, end, and move to a new database", async () => {
  const { now, t3Db, usage } = await boot();
  expect(await usage()).toEqual({ parts: [], tokens: 0 });

  const t3 = madeUpT3(t3Db);
  const turn = { id: "a", driver: "codex", status: "running", start: now - 70 * MIN, end: null, tokens: 100 };
  t3.save(turn);
  t3.save({ id: "b", driver: "claudeAgent", status: "completed", start: now - 50 * MIN, end: now, tokens: 7 });
  expect(await usage()).toEqual({ parts: [{ who: "T3 threads", pct: 5 }], tokens: 107 });

  t3.save({ ...turn, status: "completed", end: now - 65 * MIN, tokens: 250 });
  expect(await usage()).toEqual({ parts: [], tokens: 257 });
  t3.close();

  for (const end of ["", "-wal", "-shm"]) rmSync(`${t3Db}${end}`, { force: true });
  const upgraded = madeUpT3(t3Db);
  cleanup.push(upgraded.close);
  upgraded.save({ ...turn, status: "completed", end: now, tokens: 3 });
  expect(await usage()).toEqual({ parts: [{ who: "T3 threads", pct: 5 }], tokens: 3 });
});

test("the server keeps working while Usage reads a T3 database with 20,000 turns", async () => {
  const { now, t3Db, usage } = await boot();
  const t3 = madeUpT3(t3Db);
  cleanup.push(t3.close);
  t3.fill(20_000, now - 2 * 86_400_000);
  let ticks = 0;
  const ticker = setInterval(() => ticks++, 1);
  const views = await Promise.all([usage(), usage()]);
  clearInterval(ticker);
  expect(views).toEqual([
    { parts: [], tokens: 20_000 },
    { parts: [], tokens: 20_000 },
  ]);
  expect(ticks).toBeGreaterThan(0);
});

test("closing Chitti answers a Usage request that is still reading T3", async () => {
  const { close, now, t3Db, usage } = await boot();
  const t3 = madeUpT3(t3Db);
  cleanup.push(t3.close);
  t3.fill(20_000, now - 2 * 86_400_000);
  const asked = usage();
  await close();
  expect([0, 20_000]).toContain((await asked).tokens);
});
