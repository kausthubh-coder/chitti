import { constants, Database } from "bun:sqlite";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { type AppState, type ChittiEvent, EventBody } from "@chitti/core/protocol";
import { applyEvent, emptyState } from "@chitti/core/state.logic";
import { HISTORY_EVENTS, historyEntries } from "../apps/server/src/bots/history.logic.ts";

export const BASELINE = "34eb1cc54b9ef569af103fdb5410da561a2cac56";
const root = resolve(import.meta.dir, "..");
const current = { applyEvent, emptyState, historyEntries, HISTORY_EVENTS, EventBody };
type Reducers = typeof current;

const MOVED_STATE = new Set<string>([
  "memory",
  "facts",
  "imports",
  "memoryChanges",
  "tidy",
  "notedAt",
  "rules",
  "loginAccess",
  "sitesOff",
  "accountLabels",
  "signUps",
]);

const comparable = (state: AppState) =>
  Object.fromEntries(Object.entries(state).filter(([key]) => !MOVED_STATE.has(key)));

class CheckFailed extends Error {}

function check(condition: unknown, failure: string): asserts condition {
  if (!condition) throw new CheckFailed(failure);
}

async function originalReducers(): Promise<Reducers> {
  const dir = mkdtempSync(join(tmpdir(), "chitti-reducers-"));
  try {
    const archive = execFileSync(
      "git",
      [
        "--no-replace-objects",
        "archive",
        BASELINE,
        "packages/core/package.json",
        "packages/core/src",
        "apps/server/src/bots/history.logic.ts",
        "apps/server/src/calls/calls.logic.ts",
        "apps/server/src/chat/chat.logic.ts",
        "apps/server/src/memory/memory.logic.ts",
      ],
      {
        cwd: root,
        env: { ...process.env, GIT_NO_LAZY_FETCH: "1" },
        maxBuffer: 8 << 20,
        stdio: ["ignore", "pipe", "ignore"],
      },
    );
    execFileSync("tar", ["-xf", "-", "-C", dir], { input: archive, stdio: ["pipe", "ignore", "ignore"] });
    mkdirSync(join(dir, "node_modules/@chitti"), { recursive: true });
    symlinkSync(join(dir, "packages/core"), join(dir, "node_modules/@chitti/core"), "junction");
    symlinkSync(join(root, "node_modules/zod"), join(dir, "node_modules/zod"), "junction");
    const state = await import(join(dir, "packages/core/src/state.logic.ts"));
    const protocol = await import(join(dir, "packages/core/src/protocol.ts"));
    const history = await import(join(dir, "apps/server/src/bots/history.logic.ts"));
    return { ...state, ...history, EventBody: protocol.EventBody };
  } catch {
    throw new CheckFailed("baseline");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function offlineFile(input: string) {
  const file = resolve(input);
  const live = /(?:^|[\\/])\.chitti(?:-dev)?(?:[\\/]|$)/i;
  check(input && !live.test(file), "snapshot");
  const path = realpathSync(file);
  check(!live.test(path) && !lstatSync(file).isSymbolicLink(), "snapshot");
  const info = lstatSync(path, { bigint: true });
  check(info.isFile() && info.nlink === 1n && info.size > 0n, "snapshot");
  for (const suffix of ["-wal", "-shm", "-journal"]) check(!existsSync(path + suffix), "sidecar");
  return { path, dev: info.dev, ino: info.ino, size: info.size, changed: info.ctimeNs };
}

function readSnapshot<T>(input: string, inspect: (db: Database) => T) {
  const file = offlineFile(input);
  const db = new Database(
    `${pathToFileURL(file.path).href}?mode=ro&immutable=1`,
    constants.SQLITE_OPEN_READONLY | constants.SQLITE_OPEN_URI,
  );
  try {
    db.run("PRAGMA query_only=ON");
    db.run("PRAGMA trusted_schema=OFF");
    db.run("PRAGMA temp_store=MEMORY");
    check(
      db.query<{ integrity_check: string }, []>("PRAGMA integrity_check").get()?.integrity_check === "ok",
      "integrity",
    );
    const result = inspect(db);
    check(isDeepStrictEqual(file, offlineFile(input)), "changed");
    return result;
  } finally {
    db.close();
  }
}

type EventRow = {
  seq: number;
  at: number;
  type: string;
  bot_id: string | null;
  command_id: string | null;
  payload: string;
};
type Receipt = { command_id: string; ok: number; error: string | null; seq: number; at: number };

function decode(row: EventRow, schema: typeof EventBody) {
  const body = JSON.parse(row.payload) as EventBody;
  check(body?.type === row.type && !("seq" in body) && !("at" in body), "payload");
  const input =
    body.type === "bot.created" && body.bot.skills === undefined ? { ...body, bot: { ...body.bot, skills: [] } } : body;
  check(schema.safeParse(input).success, "schema");
  const owner =
    body.type === "bot.created"
      ? body.bot.id
      : body.type === "item.added"
        ? body.item.botId
        : "botId" in body
          ? (body.botId ?? null)
          : null;
  check(row.bot_id === owner, "owner");
  return { ...body, seq: row.seq, at: row.at };
}

function scan(db: Database, replay?: (row: EventRow) => void) {
  const digest = createHash("sha256");
  const record = (row: unknown) => digest.update(JSON.stringify(row)).update("\n");
  const commands = new Map<string, number>();
  let events = 0;
  let receipts = 0;
  record("events");
  const rows = db.query<EventRow, []>("SELECT seq,type,bot_id,at,command_id,payload FROM events ORDER BY seq");
  for (const row of rows.iterate()) {
    check(row.seq === ++events && Number.isSafeInteger(row.at), "sequence");
    if (row.command_id !== null) {
      check(typeof row.command_id === "string" && row.command_id.length, "command");
      const last = commands.get(row.command_id);
      check(last === undefined || last === row.seq - 1, "command");
      commands.set(row.command_id, row.seq);
    }
    record(row);
    replay?.(row);
  }
  const tip = db.query<{ seq: number }, []>("SELECT seq FROM sqlite_sequence WHERE name='events'").get();
  check(events > 0 && tip?.seq === events, "sequence");
  record("receipts");
  const seen = new Set<string>();
  for (const row of db.query<Receipt, []>("SELECT command_id,ok,error,seq,at FROM receipts ORDER BY rowid").iterate()) {
    const id = row.command_id;
    check(typeof id === "string" && id.length && !seen.has(id), "receipt");
    seen.add(id);
    check(
      Number.isSafeInteger(row.at) && Number.isSafeInteger(row.seq) && row.seq >= 0 && row.seq <= events,
      "receipt",
    );
    check(row.ok === 1 ? row.error === null : row.ok === 0 && typeof row.error === "string", "receipt");
    if (commands.has(id)) {
      check(row.ok === 1 && commands.get(id) === row.seq, "receipt");
      commands.delete(id);
    }
    record(row);
    receipts++;
  }
  check(commands.size === 0, "receipt");
  const metadata = (name: string) => {
    record(name);
    let count = 0;
    for (const row of db.query(`SELECT * FROM ${name} ORDER BY rowid`).iterate()) {
      record(row);
      count++;
    }
    return count;
  };
  const chatUploads = metadata("chat_uploads");
  const workspaceUploads = metadata("workspace_uploads");
  const approvalRuns = metadata("approval_runs");
  return { events, receipts, chatUploads, workspaceUploads, approvalRuns, digest: digest.digest("hex") };
}

function withoutNewFields(bot: AppState["bots"][string], cards: AppState["cards"]) {
  const { grants: _, readAt: __, ...kept } = bot as typeof bot & { grants?: unknown };
  return {
    ...kept,
    items: bot.items.map((item) => {
      if (item.kind !== "card" || !item.closed) return item;
      const { closed, ...rest } = item;
      const card = cards[item.id];
      if (card) {
        const { status, why, by, commandId } = card.close ?? {};
        check(isDeepStrictEqual(closed, { at: card.closedAt, status, why, by, commandId }), "cards");
      }
      return rest;
    }),
  };
}

type Generations = Map<string, { fromSeq: number | undefined; toSeq: number | undefined }>;

function compareState(before: AppState, old: AppState, prior: AppState, next: AppState, generations: Generations) {
  check(old.seq === next.seq, "replay");
  if (old.bots !== before.bots || next.bots !== prior.bots) {
    check(isDeepStrictEqual(Object.keys(old.bots), Object.keys(next.bots)), "bots");
    for (const [id, bot] of Object.entries(old.bots)) {
      if (before.bots[id] !== bot || prior.bots[id] !== next.bots[id])
        check(
          isDeepStrictEqual(withoutNewFields(bot, old.cards), withoutNewFields(next.bots[id]!, next.cards)),
          "timeline",
        );
    }
  }
  if (before.handoffs !== old.handoffs || prior.handoffs !== next.handoffs) {
    const expected = Object.fromEntries(
      Object.entries(old.handoffs).map(([id, h]) => [id, { ...h, ...generations.get(id) }]),
    );
    check(isDeepStrictEqual(expected, next.handoffs), "handoffs");
  }
  for (const key of Object.keys({ ...before, ...old, ...prior, ...next }) as (keyof AppState)[]) {
    if (key === "bots" || key === "handoffs" || MOVED_STATE.has(key)) continue;
    if (before[key] !== old[key] || prior[key] !== next[key])
      check(isDeepStrictEqual(old[key], next[key]), key === "cards" ? "cards" : "state");
  }
}

function compareLog(db: Database, baseline: Reducers, candidate: Reducers) {
  let old = baseline.emptyState();
  let next = candidate.emptyState();
  check(isDeepStrictEqual(comparable(old), comparable(next)), "initial");
  const generations: Generations = new Map();
  const ids = new Set<string>();
  const chats = new Map<string, { events: ChittiEvent[]; items: Set<string> }>();
  const counts = {
    botCreations: 0,
    botDeletions: 0,
    historyEntries: 0,
    itemPosts: 0,
    itemRevisions: 0,
    attachments: 0,
    assignments: 0,
    assignmentUpdates: 0,
    assignmentEnds: 0,
    handoffs: 0,
  };
  const finishChat = (id: string) => {
    const chat = chats.get(id);
    check(chat, "bots");
    const history = (version: Reducers) => {
      const types = new Set<string>(version.HISTORY_EVENTS);
      const events = chat.events.filter((e) => types.has(e.type));
      return version.historyEntries(structuredClone(events), id);
    };
    const expected = history(baseline);
    check(isDeepStrictEqual(expected, history(candidate)), "history");
    counts.historyEntries += expected.length;
    chats.delete(id);
  };
  const historyTypes = new Set<string>([...baseline.HISTORY_EVENTS, ...candidate.HISTORY_EVENTS]);
  const records = scan(db, (row) => {
    const event = decode(row, baseline.EventBody);
    if (event.type === "bot.created") {
      check(!chats.has(event.bot.id), "bots");
      chats.set(event.bot.id, { events: [], items: new Set() });
      ids.add(event.bot.id);
      counts.botCreations++;
    } else if (event.type === "bot.deleted") {
      finishChat(event.botId);
      counts.botDeletions++;
    } else if (event.type === "handoff.asked") {
      const { id, from, to, thread } = event.handoff;
      if (!thread) generations.set(id, { fromSeq: old.bots[from]?.createdSeq, toSeq: old.bots[to]?.createdSeq });
      counts.handoffs++;
    } else if (event.type === "work.started") counts.assignments++;
    else if (event.type === "work.updated") counts.assignmentUpdates++;
    else if (event.type === "work.ended") counts.assignmentEnds++;
    if (historyTypes.has(event.type)) {
      const chat = row.bot_id && chats.get(row.bot_id);
      check(chat, "owner");
      chat.events.push(event);
      if (event.type === "item.added") {
        counts.itemPosts++;
        if (chat.items.has(event.item.id)) counts.itemRevisions++;
        chat.items.add(event.item.id);
        if (event.item.kind === "user") counts.attachments += event.item.attachments?.length ?? 0;
      }
    }
    const before = old;
    const prior = next;
    old = baseline.applyEvent(before, event);
    next = candidate.applyEvent(prior, { ...JSON.parse(row.payload), seq: row.seq, at: row.at });
    check(old.seq === row.seq, "replay");
    compareState(before, old, prior, next, generations);
  });
  check(ids.size > 0 && isDeepStrictEqual([...chats.keys()].sort(), Object.keys(next.bots).sort()), "bots");
  for (const id of chats.keys()) finishChat(id);
  const cards = Object.values(next.cards);
  const openCards = cards.filter((card) => card.status === "open").length;
  return {
    ...records,
    ...counts,
    distinctBotIds: ids.size,
    activeBots: Object.keys(next.bots).length,
    openCards,
    settledCards: cards.length - openCards,
  };
}

export function compareSnapshots(
  snapshot: string,
  other: string | undefined,
  baseline: Reducers,
  candidate: Reducers = current,
) {
  const result = readSnapshot(snapshot, (db) => compareLog(db, baseline, candidate));
  if (other !== undefined) {
    const copy = readSnapshot(other, (db) => scan(db));
    check(result.digest === copy.digest, "records");
  }
  return result;
}

if (import.meta.main) {
  try {
    const args = Bun.argv.slice(2);
    check(args[0] === "--snapshot" && (args.length === 2 || (args.length === 4 && args[2] === "--candidate")), "usage");
    const report = compareSnapshots(args[1]!, args[3], await originalReducers());
    console.log(JSON.stringify({ ok: true, ...report }));
  } catch (error) {
    console.log(JSON.stringify({ ok: false, check: error instanceof CheckFailed ? error.message : "invalid" }));
    process.exitCode = 1;
  }
}
