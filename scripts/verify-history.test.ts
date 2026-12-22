import { Database } from "bun:sqlite";
import { afterAll, expect, test } from "bun:test";
import {
  copyFileSync,
  linkSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Bot, type ChatItem, EventBody } from "@chitti/core/protocol";
import { applyEvent, emptyState } from "@chitti/core/state.logic";
import { HISTORY_EVENTS, historyEntries } from "../apps/server/src/bots/history.logic.ts";
import { openEventLog } from "../apps/server/src/events/eventLog.ts";
import { BASELINE, compareSnapshots } from "./verify-history.ts";

const dir = mkdtempSync(join(tmpdir(), "chitti-history-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const snapshot = join(dir, "private-history %#.sqlite");
const reducers = { applyEvent, emptyState, EventBody, historyEntries, HISTORY_EVENTS };
const botId = "private-test";
const at = 1787225000000;
const bot: Omit<Bot, "job"> & { about: string } = {
  id: botId,
  color: "blue",
  blob: 0,
  about: "private label",
  task: "",
  apps: [],
  skills: [],
  createdAt: at,
};
const message = (id: string, text: string, owner = botId): EventBody => ({
  type: "item.added",
  item: { kind: "user", id, botId: owner, at, text },
});
const question = (id: string): ChatItem => ({
  kind: "card",
  id,
  botId,
  at,
  answer: null,
  waiter: { kind: "message", workId: "task-a", worker: "sol", revision: 1 },
  card: {
    type: "question",
    prompt: "private prompt",
    options: [
      { key: "a", label: "one" },
      { key: "b", label: "two" },
    ],
  },
});

function fixture() {
  const source = join(dir, "writer.sqlite");
  const log = openEventLog(source, () => at);
  try {
    log.commit("private-command", () => [
      { type: "bot.created", bot },
      { type: "bot.created", bot: { ...bot, id: "archive" } },
      { type: "bot.created", bot: { ...bot, id: "former" } },
    ]);
    log.append(
      message("same", "private deleted entry", "archive"),
      { type: "bot.deleted", botId: "archive" },
      { type: "bot.created", bot: { ...bot, id: "archive" } },
      message("same", "private replacement", "archive"),
      { type: "bot.deleted", botId: "former" },
      message("revision", "private early draft"),
      message("revision", "private revised draft"),
      { type: "item.added", item: { kind: "steps", id: "progress", botId, at, open: true, steps: [] } },
      {
        type: "steps.updated",
        itemId: "progress",
        botId,
        steps: [{ kind: "search", title: "private step" }],
        open: false,
      },
    );
    log.importHistory(
      Array.from({ length: 302 }, (_, index) => ({
        at: at - index,
        body: message(`row-${index}`, `private text ${index}`),
      })),
    );
    log.recordUpload(botId, "private-file.txt", "a".repeat(64), 44);
    log.registerWorkspaceUpload(botId, "private-workspace.txt", "b".repeat(64), 21);
    log.startApproval("decision", "c".repeat(64));
    log.finishApproval("decision", "private result", null);
    log.append(
      {
        type: "item.added",
        item: {
          kind: "user",
          id: "upload",
          botId,
          at,
          text: "private file",
          attachments: [{ path: "private-file.txt" }],
        },
      },
      { type: "work.started", botId, workId: "task-a", worker: "sol", task: "private task" },
      { type: "work.updated", botId, workId: "task-a", update: "private update" },
      { type: "item.added", item: question("answered") },
      { type: "card.answered", botId, itemId: "answered", answer: { type: "option", key: "a" } },
      { type: "item.added", item: question("closed") },
      {
        type: "card.closed",
        botId,
        itemId: "closed",
        close: { status: "expired", why: "timeout", by: "chitti", via: "chitti", commandId: null },
      },
      { type: "work.ended", botId, workId: "task-a", status: "completed", report: "private report" },
      { type: "item.added", item: { ...question("pending"), waiter: { kind: "message" } } as ChatItem },
      { type: "handoff.asked", handoff: { id: "request", from: botId, to: "archive", task: "private handoff" } },
      { type: "handoff.answered", handoffId: "request", text: "private answer" },
      { type: "call.started", botId, callId: "conversation", from: "bot", reason: null },
      { type: "call.answered", botId, callId: "conversation" },
      { type: "call.said", botId, callId: "conversation", role: "you", text: "private voice" },
      { type: "call.ended", botId, callId: "conversation", status: "ended" },
    );
    log.commit("private-rejection", () => {
      throw new Error("private reason");
    });
    log.commit("private-noop", () => []);
  } finally {
    log.close();
  }
  const db = new Database(source);
  try {
    db.run("UPDATE events SET payload=json_remove(payload,'$.bot.skills') WHERE seq=1");
    db.run("VACUUM INTO ?", [snapshot]);
  } finally {
    db.close();
  }
}

fixture();

function altered(sql: string) {
  const file = join(dir, `${crypto.randomUUID()}.sqlite`);
  copyFileSync(snapshot, file);
  const db = new Database(file);
  try {
    db.run(sql);
  } finally {
    db.close();
  }
  return file;
}

function cli(...args: string[]) {
  const proc = Bun.spawnSync([process.execPath, join(import.meta.dir, "verify-history.ts"), ...args]);
  expect(proc.stderr.toString()).toBe("");
  const output = proc.stdout.toString();
  expect(output).not.toContain("private");
  expect(output).not.toContain(dir);
  return { code: proc.exitCode, report: JSON.parse(output) };
}

test("the CLI checks the pinned reducers or fails closed when Git history is unavailable", () => {
  const available =
    Bun.spawnSync(["git", "cat-file", "-e", `${BASELINE}^{commit}`], {
      env: { ...process.env, GIT_NO_LAZY_FETCH: "1" },
    }).exitCode === 0;
  const result = cli("--snapshot", snapshot);
  if (!available) {
    expect(result).toEqual({ code: 1, report: { ok: false, check: "baseline" } });
    return;
  }
  expect(result.code).toBe(0);
  expect(result.report).toEqual({
    ok: true,
    digest: expect.stringMatching(/^[a-f0-9]{64}$/),
    events: 329,
    receipts: 3,
    botCreations: 4,
    botDeletions: 2,
    activeBots: 2,
    distinctBotIds: 3,
    historyEntries: 311,
    itemPosts: 311,
    itemRevisions: 1,
    attachments: 1,
    chatUploads: 1,
    workspaceUploads: 1,
    approvalRuns: 1,
    openCards: 1,
    settledCards: 2,
    assignments: 1,
    assignmentUpdates: 1,
    assignmentEnds: 1,
    handoffs: 1,
  });
  const candidate = altered("UPDATE events SET payload=replace(payload,'private early draft','tampered') WHERE seq=9");
  expect(cli("--snapshot", snapshot, "--candidate", candidate)).toEqual({
    code: 1,
    report: { ok: false, check: "records" },
  });
  expect(cli("--snapshot", altered("UPDATE events SET payload='private invalid JSON' WHERE seq=1")).code).toBe(1);
});

test("read-only checks leave standalone copies untouched and reject sidecars", () => {
  const copy = join(dir, "copy.sqlite");
  copyFileSync(snapshot, copy);
  const before = readFileSync(snapshot);
  const files = readdirSync(dir);
  const report = compareSnapshots(snapshot, copy, reducers);
  expect(report.historyEntries).toBe(311);
  expect(readFileSync(snapshot)).toEqual(before);
  expect(readFileSync(copy)).toEqual(before);
  expect(readdirSync(dir)).toEqual(files);
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    writeFileSync(copy + suffix, "private");
    expect(() => compareSnapshots(copy, undefined, reducers)).toThrow("sidecar");
    rmSync(copy + suffix);
  }
  const alias = join(dir, "alias.sqlite");
  symlinkSync(copy, alias);
  expect(() => compareSnapshots(alias, undefined, reducers)).toThrow("snapshot");
  linkSync(copy, join(dir, "hardlink.sqlite"));
  expect(() => compareSnapshots(copy, undefined, reducers)).toThrow("snapshot");
  expect(() => compareSnapshots(join(dir, ".chitti", "events.sqlite"), undefined, reducers)).toThrow("snapshot");
  expect(cli()).toEqual({ code: 1, report: { ok: false, check: "usage" } });
});

test("integrity, receipt and identity violations fail even with only a single snapshot", () => {
  const broken = join(dir, "broken.sqlite");
  writeFileSync(broken, "private unreadable DB");
  expect(() => compareSnapshots(broken, undefined, reducers)).toThrow();
  for (const [sql, reason] of [
    ["DELETE FROM events WHERE seq=5", "sequence"],
    ["DELETE FROM events WHERE seq=(SELECT MAX(seq) FROM events)", "sequence"],
    ["UPDATE events SET type='bot.deleted' WHERE seq=9", "payload"],
    ["UPDATE events SET bot_id='archive' WHERE seq=9", "owner"],
    ["UPDATE events SET payload=json_remove(payload,'$.item.text') WHERE seq=9", "schema"],
    ["INSERT INTO events(type,bot_id,at,payload) SELECT type,bot_id,at,payload FROM events WHERE seq=1", "bots"],
    ["DELETE FROM receipts WHERE command_id='private-command'", "receipt"],
    ["UPDATE receipts SET seq=2 WHERE command_id='private-command'", "receipt"],
    ["UPDATE receipts SET ok=1 WHERE command_id='private-rejection'", "receipt"],
  ] as const) {
    const copy = altered(sql);
    expect(() => compareSnapshots(copy, undefined, reducers)).toThrow(reason);
  }
});

test("a second copy must match every ordered event, receipt and upload or approval record", () => {
  for (const sql of [
    "UPDATE events SET payload=replace(payload,'private deleted entry','masked') WHERE seq=4",
    "UPDATE events SET payload=replace(payload,'private early draft','masked') WHERE seq=9",
    "UPDATE events SET payload=json_set(payload,'$.item.text',CASE seq WHEN 13 THEN 'private text 1' ELSE 'private text 0' END) WHERE seq IN (13,14)",
    "INSERT INTO events(type,bot_id,at,payload) SELECT type,bot_id,at,payload FROM events WHERE seq=10",
    "UPDATE events SET at=at+1 WHERE type='work.updated'",
    "UPDATE events SET payload=json_set(payload,'$.item.waiter.workId','wrong') WHERE type='item.added' AND json_extract(payload,'$.item.id')='answered'",
    "UPDATE events SET payload=json_set(payload,'$.item.waiter.revision',0) WHERE type='item.added' AND json_extract(payload,'$.item.id')='closed'",
    "UPDATE events SET payload=json_set(payload,'$.handoff.to','former') WHERE type='handoff.asked'",
    "UPDATE events SET payload=json_set(payload,'$.item.attachments[0].path','wrong') WHERE type='item.added' AND json_extract(payload,'$.item.id')='upload'",
    "DELETE FROM receipts WHERE command_id='private-noop'",
    "UPDATE receipts SET error='different' WHERE ok=0",
    "UPDATE chat_uploads SET message='different'",
    "DELETE FROM workspace_uploads",
    "UPDATE approval_runs SET result=NULL",
  ]) {
    const copy = altered(sql);
    expect(() => compareSnapshots(snapshot, copy, reducers)).toThrow("records");
  }
});

test("a reducer cannot lose a transient revision, a settled card or a work update and recover by the final event", () => {
  for (const [missing, reason] of [
    ["steps.updated", "timeline"],
    ["card.closed", "timeline"],
    ["work.updated", "timeline"],
  ] as const) {
    const changed: typeof reducers = {
      ...reducers,
      applyEvent: (state, event) => (event.type === missing ? { ...state, seq: event.seq } : applyEvent(state, event)),
    };
    expect(() => compareSnapshots(snapshot, undefined, reducers, changed)).toThrow(reason);
  }
});

test("full history comparison catches a dropped deleted chat and reordered items outside the visible window", () => {
  const dropped: typeof reducers = {
    ...reducers,
    historyEntries: (events, id) => (id === "archive" ? [] : historyEntries(events, id)),
  };
  expect(() => compareSnapshots(snapshot, undefined, reducers, dropped)).toThrow("history");
  const reordered: typeof reducers = {
    ...reducers,
    historyEntries: (events, id) => {
      const items = historyEntries(events, id);
      if (items.length > 300) [items[0], items[1]] = [items[1]!, items[0]!];
      return items;
    },
  };
  expect(() => compareSnapshots(snapshot, undefined, reducers, reordered)).toThrow("history");
});
