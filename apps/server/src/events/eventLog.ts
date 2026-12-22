import { Database } from "bun:sqlite";
import type {
  ApprovalCard,
  ApprovalHistory,
  ApprovalRecord,
  AppState,
  CallHistoryPage,
  ChittiEvent,
  EventBody,
  Notice,
  ToolUse,
} from "@chitti/core/protocol";
import { CHAT_ORIGIN } from "@chitti/core/protocol";
import { applyEvent, emptyState, replayCall, withTurnOutcome } from "@chitti/core/state.logic";
import type { ToolCall } from "../tools/gateway.ts";
import { toolOrigin } from "../tools/runContext.ts";
import { currentEvent } from "./oldEvents.logic.ts";

export type EventLog = ReturnType<typeof openEventLog>;

export type WaitingCall = ToolCall & { caller: string; use?: Pick<ToolUse, "app" | "tool">; quiet?: true };

type Row = { seq: number; at: number; payload: string };
type ApprovalRow = Omit<ApprovalRecord, "card" | "together"> & { card: string; together: number | null };
const WEEK = 7 * 24 * 60 * 60_000;

export function openEventLog(path: string, now: () => number = Date.now) {
  const db = new Database(path, { create: true, strict: true });
  db.run("PRAGMA journal_mode = WAL");
  db.run("PRAGMA synchronous = NORMAL");
  db.run(`CREATE TABLE IF NOT EXISTS events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL,
    bot_id TEXT,
    at INTEGER NOT NULL,
    command_id TEXT,
    payload TEXT NOT NULL
  )`);
  db.run("CREATE INDEX IF NOT EXISTS events_command ON events(command_id)");
  db.run("CREATE INDEX IF NOT EXISTS events_bot_type ON events(bot_id, type)");
  db.run(`CREATE INDEX IF NOT EXISTS call_events ON events(bot_id, json_extract(payload,'$.callId'), seq)
    WHERE type IN ('call.started','call.answered','call.said','call.did','call.ended')`);
  const callEnds = db.prepare<{ seq: number; id: string }, [string, number, number]>(`
    SELECT seq,json_extract(payload,'$.callId') AS id FROM events
    WHERE bot_id=? AND type='call.ended' AND seq>? AND seq<? ORDER BY seq DESC LIMIT 21`);
  const callEvents = db.prepare<Row, [string, string, number, number]>(`
    SELECT seq,at,payload FROM events WHERE bot_id=? AND json_extract(payload,'$.callId')=? AND seq>? AND seq<=?
    AND type IN ('call.started','call.answered','call.said','call.did','call.ended') ORDER BY seq`);
  db.run(`CREATE INDEX IF NOT EXISTS approval_posts
    ON events(bot_id, json_extract(payload, '$.item.id'))
    WHERE type = 'item.added' AND json_extract(payload, '$.item.card.type') = 'approval'`);
  db.run(`CREATE INDEX IF NOT EXISTS card_closes ON events(seq)
    WHERE type IN ('card.closed', 'card.answered')`);
  db.run(`CREATE INDEX IF NOT EXISTS card_close_times ON events(at)
    WHERE type IN ('card.closed', 'card.answered')`);
  db.run(`CREATE INDEX IF NOT EXISTS webhook_deliveries
    ON events(json_extract(payload, '$.webhookId'), json_extract(payload, '$.deliveryHash'))
    WHERE type = 'webhook.received'`);
  db.run(`CREATE INDEX IF NOT EXISTS webhook_bodies
    ON events(json_extract(payload, '$.webhookId'), json_extract(payload, '$.bodyHash'))
    WHERE type = 'webhook.received'`);
  db.run(`CREATE INDEX IF NOT EXISTS webhook_rate
    ON events(json_extract(payload, '$.routineId'), at)
    WHERE type = 'webhook.received'`);
  db.run(`CREATE TABLE IF NOT EXISTS receipts (
    command_id TEXT PRIMARY KEY,
    ok INTEGER NOT NULL,
    error TEXT,
    seq INTEGER NOT NULL,
    at INTEGER NOT NULL
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS approval_runs (
    item_id TEXT PRIMARY KEY,
    request_digest TEXT,
    result TEXT,
    error TEXT
  )`);
  db.run("CREATE TABLE IF NOT EXISTS waiting_calls (item_id TEXT PRIMARY KEY, call TEXT NOT NULL)");
  db.run(`CREATE TABLE IF NOT EXISTS chat_uploads (
    bot_id TEXT NOT NULL, path TEXT NOT NULL, id TEXT UNIQUE NOT NULL,
    digest TEXT NOT NULL, size INTEGER NOT NULL, message TEXT, position INTEGER, PRIMARY KEY(bot_id,path)
  )`);
  db.run(`CREATE TABLE IF NOT EXISTS workspace_uploads (
    bot_id TEXT NOT NULL, path TEXT NOT NULL, id TEXT UNIQUE NOT NULL,
    digest TEXT NOT NULL, size INTEGER NOT NULL, PRIMARY KEY(bot_id,path)
  )`);
  const registerWorkspaceUpload = db.prepare<{ id: string }, [string, string, string, string, number]>(
    `INSERT INTO workspace_uploads(bot_id,path,id,digest,size)
     SELECT ?1,?2,?3,?4,?5 WHERE NOT EXISTS (SELECT 1 FROM chat_uploads WHERE bot_id=?1 AND path=?2)
     ON CONFLICT(bot_id,path) DO UPDATE SET
     id=CASE WHEN digest=excluded.digest THEN id ELSE excluded.id END, digest=excluded.digest, size=excluded.size
     RETURNING id`,
  );
  const bindUpload = db.prepare(
    "UPDATE chat_uploads SET message=?, position=? WHERE bot_id=? AND path=? AND message IS NULL",
  );
  db.run("DROP TABLE IF EXISTS screen_runs");
  const startApproval = db.prepare("INSERT OR IGNORE INTO approval_runs (item_id, request_digest) VALUES (?, ?)");
  const finishApproval = db.prepare("UPDATE approval_runs SET result = ?, error = ? WHERE item_id = ?");
  const approvalRun = db.prepare<
    { request_digest: string | null; result: string | null; error: string | null },
    [string]
  >("SELECT request_digest, result, error FROM approval_runs WHERE item_id = ?");

  db.transaction(() => {
    db.run(`CREATE TABLE IF NOT EXISTS alert_delivery (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      through_seq INTEGER NOT NULL
    )`);
    db.run("INSERT OR IGNORE INTO alert_delivery SELECT 1, COALESCE(MAX(seq), 0) FROM events");
    db.run(`CREATE TABLE IF NOT EXISTS alert_device_delivery (
      device_id TEXT PRIMARY KEY,
      through_seq INTEGER NOT NULL
    )`);
  })();
  const alertThrough = db.prepare<{ through_seq: number }, [string]>(`SELECT COALESCE(
    (SELECT through_seq FROM alert_device_delivery WHERE device_id = ?1),
    MAX(
      (SELECT through_seq FROM alert_delivery WHERE id = 1),
      COALESCE((SELECT MIN(seq) FROM events
        WHERE type = 'device.registered' AND json_extract(payload, '$.device.id') = ?1), 0)
    )
  ) AS through_seq`);
  const confirmAlerts = db.prepare(`INSERT INTO alert_device_delivery (device_id, through_seq) VALUES (?, ?)
    ON CONFLICT (device_id) DO UPDATE SET through_seq = MAX(alert_device_delivery.through_seq, excluded.through_seq)`);
  const alertEvents = db.prepare<Row, [number, number]>(`SELECT seq, at, payload FROM events
    WHERE seq > ? AND seq <= ? AND (
      type IN ('card.closed', 'card.answered')
      OR (json_extract(payload, '$.status') = 'failed' AND (
        type = 'routine.run.ended'
        OR (type IN ('turn.ended', 'work.ended') AND json_type(payload, '$.failure') = 'object')
      ))
      OR (type = 'item.added' AND json_array_length(payload, '$.item.supersedes') > 0)
    )
    ORDER BY seq`);
  db.run(`CREATE TABLE IF NOT EXISTS alert_reminders (
    item_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    due_at INTEGER NOT NULL,
    PRIMARY KEY (item_id, device_id)
  )`);
  db.run("CREATE INDEX IF NOT EXISTS alert_reminders_due ON alert_reminders(due_at)");
  const scheduleReminder = db.prepare("INSERT OR IGNORE INTO alert_reminders VALUES (?, ?, ?)");
  const nextReminder = db.prepare<{ due_at: number | null }, []>("SELECT MIN(due_at) AS due_at FROM alert_reminders");
  const takeReminders = db.prepare<{ item_id: string; device_id: string }, [number]>(
    "DELETE FROM alert_reminders WHERE due_at <= ? RETURNING item_id, device_id",
  );
  db.run(`CREATE TABLE IF NOT EXISTS held_notices (
    key TEXT NOT NULL,
    seq INTEGER NOT NULL,
    due_at INTEGER NOT NULL,
    notice TEXT NOT NULL,
    PRIMARY KEY (key, seq)
  )`);
  db.run("CREATE INDEX IF NOT EXISTS held_notices_due ON held_notices(due_at)");
  const holdNotice = db.prepare("INSERT OR IGNORE INTO held_notices VALUES (?, ?, ?, ?)");
  const hasHeldNotice = db.prepare("SELECT 1 FROM held_notices WHERE key = ? LIMIT 1");
  const nextHeld = db.prepare<{ due_at: number | null }, []>("SELECT MIN(due_at) AS due_at FROM held_notices");
  const dueNotices = db.prepare<{ notice: string }, [number]>(
    "SELECT notice FROM held_notices WHERE due_at <= ? ORDER BY due_at, seq",
  );
  const removeHeldNotice = db.prepare("DELETE FROM held_notices WHERE key = ? AND seq = ?");

  const insert = db.prepare<{ seq: number }, [string, string | null, number, string | null, string]>(
    "INSERT INTO events (type, bot_id, at, command_id, payload) VALUES (?, ?, ?, ?, ?) RETURNING seq",
  );
  const insertReceipt = db.prepare("INSERT INTO receipts (command_id, ok, error, seq, at) VALUES (?, ?, ?, ?, ?)");
  const findReceipt = db.prepare<{ ok: number; error: string | null; seq: number }, [string]>(
    "SELECT ok, error, seq FROM receipts WHERE command_id = ?",
  );
  const since = db.prepare<Row, [number]>("SELECT seq, at, payload FROM events WHERE seq > ? ORDER BY seq");
  const lastCommandEvent = db.prepare<Row, [string]>(
    "SELECT seq, at, payload FROM events WHERE command_id = ? ORDER BY seq DESC LIMIT 1",
  );
  const byTypeSince = db.prepare<Row, [string, number]>(
    "SELECT seq, at, payload FROM events WHERE type IN (SELECT value FROM json_each(?)) AND at >= ? ORDER BY seq",
  );

  const ofType = db.prepare<Row, [string]>(
    "SELECT seq, at, payload FROM events WHERE type IN (SELECT value FROM json_each(?)) ORDER BY seq",
  );
  const byBotSince = db.prepare<Row, [string, number, string]>(
    "SELECT seq, at, payload FROM events WHERE bot_id = ? AND seq > ? AND type IN (SELECT value FROM json_each(?)) ORDER BY seq",
  );

  const assignmentEvents = db.prepare<Row, [string, number, string | null, number, number]>(`
    WITH wanted AS (
      SELECT json_extract(payload,'$.workId') AS work_id FROM events
      WHERE bot_id=?1 AND seq>?2 AND seq<?4 AND type='work.started'
        AND (?3 IS NULL OR json_extract(payload,'$.workId')=?3)
      ORDER BY seq DESC LIMIT ?5
    )
    SELECT seq,at,payload FROM events WHERE bot_id=?1 AND seq>?2
      AND type IN ('work.started','work.updated','work.ended')
      AND json_extract(payload,'$.workId') IN (SELECT work_id FROM wanted)
    ORDER BY seq
  `);
  const webhookDelivery = db.prepare<{ seq: number }, [string, string]>(`
    SELECT seq FROM events WHERE type = 'webhook.received'
      AND json_extract(payload, '$.webhookId') = ? AND json_extract(payload, '$.deliveryHash') = ? LIMIT 1
  `);
  const webhookBody = db.prepare<{ seq: number }, [string, string]>(`
    SELECT seq FROM events WHERE type = 'webhook.received'
      AND json_extract(payload, '$.webhookId') = ? AND json_extract(payload, '$.bodyHash') = ? LIMIT 1
  `);
  const webhookCount = db.prepare<{ count: number }, [string, number]>(`
    SELECT count(*) AS count FROM events WHERE type = 'webhook.received'
      AND json_extract(payload, '$.routineId') = ? AND at > ?
  `);

  const writtenSince = db.prepare<{ seq: number }, [string, number]>(`SELECT seq FROM events
    WHERE bot_id=? AND type='item.added' AND seq>?
    AND json_extract(payload,'$.item.kind')='user' AND json_extract(payload,'$.item.privateToChat') IS NOT 1
    ORDER BY seq DESC LIMIT 1`);
  const itemRow = db.prepare<Row, [number]>("SELECT seq,at,payload FROM events WHERE seq=? AND type='item.added'");
  const itemSeq = db.prepare<{ seq: number }, [string, string]>(
    "SELECT seq FROM events WHERE bot_id = ? AND type = 'item.added' AND json_extract(payload, '$.item.id') = ? ORDER BY seq DESC LIMIT 1",
  );
  const approvalDecisions = `
    SELECT closed.seq, closed.bot_id AS botId, json_extract(closed.payload, '$.itemId') AS itemId,
      json_extract(posted.payload, '$.item.card') AS card,
      json_extract(posted.payload, '$.item.at') AS askedAt, closed.at AS decidedAt,
      CASE COALESCE(json_extract(closed.payload, '$.close.answer.type'), json_extract(closed.payload, '$.answer.type'))
        WHEN 'approve' THEN 'approved' ELSE 'denied' END AS result,
      COALESCE(json_extract(closed.payload, '$.close.via'), 'web') AS via,
      json_extract(closed.payload, '$.close.together') AS together
    FROM events AS closed
    JOIN events AS created ON created.seq = (
      SELECT MAX(seq) FROM events
      WHERE bot_id = closed.bot_id AND type IN ('bot.created', 'bot.deleted')
    ) AND created.type = 'bot.created'
    JOIN events AS posted ON posted.seq = (
      SELECT seq FROM events
      WHERE type = 'item.added' AND json_extract(payload, '$.item.card.type') = 'approval'
        AND bot_id = closed.bot_id AND json_extract(payload, '$.item.id') = json_extract(closed.payload, '$.itemId')
        AND seq > created.seq AND seq < closed.seq
      ORDER BY seq DESC LIMIT 1
    )
    WHERE closed.type IN ('card.closed', 'card.answered') AND (
      (closed.type = 'card.closed' AND json_extract(closed.payload, '$.close.status') = 'answered'
        AND json_extract(closed.payload, '$.close.answer.type') IN ('approve', 'decline'))
      OR (closed.type = 'card.answered' AND json_extract(closed.payload, '$.answer.type') IN ('approve', 'decline'))
    )
  `;
  const approvalHistory = db.prepare<ApprovalRow, [number, number]>(`
    SELECT * FROM (${approvalDecisions}) WHERE seq < ? ORDER BY seq DESC LIMIT ?
  `);
  const weeklyApprovals = db.prepare<NonNullable<ApprovalHistory["weekly"]>, [number]>(`
    SELECT COUNT(*) FILTER (WHERE result = 'approved') AS approved,
      COUNT(*) FILTER (WHERE result = 'denied') AS denied
    FROM (${approvalDecisions}) WHERE decidedAt > ?
  `);

  db.run("CREATE TABLE IF NOT EXISTS notice_ledger (slot INTEGER PRIMARY KEY CHECK (slot = 1), id TEXT NOT NULL)");
  db.run("INSERT OR IGNORE INTO notice_ledger VALUES (1, ?)", [crypto.randomUUID()]);
  const noticeLedgerId = db.query<{ id: string }, []>("SELECT id FROM notice_ledger WHERE slot = 1").get()!.id;

  const decode = (row: Row): ChittiEvent => ({
    ...currentEvent(JSON.parse(row.payload) as EventBody),
    seq: row.seq,
    at: row.at,
  });

  let state: AppState = since.all(0).map(decode).reduce(applyEvent, emptyState());
  const listeners = new Set<(event: ChittiEvent, before: AppState, after: AppState) => void>();

  const write = db.transaction((bodies: EventBody[], commandId: string | null, stamps?: number[]) => {
    const resolving = bodies.some((body) => body.type === "turn.ended" && body.status === "failed");
    let before = state;
    return bodies.map((written, i) => {
      const body =
        written.type === "tool.used"
          ? {
              ...written,
              use: {
                ...written.use,
                origin:
                  written.use.origin ??
                  toolOrigin(written.use.botId) ??
                  before.bots[written.use.botId]?.turn?.origin ??
                  CHAT_ORIGIN,
              },
            }
          : resolving
            ? withTurnOutcome(before, written)
            : written;
      const at = stamps?.[i] ?? now();
      const botId =
        body.type === "bot.created"
          ? body.bot.id
          : body.type === "item.added"
            ? body.item.botId
            : "botId" in body
              ? (body.botId ?? null)
              : null;
      if (body.type === "bot.deleted") {
        db.run("DELETE FROM chat_uploads WHERE bot_id=?", [body.botId]);
        db.run("DELETE FROM workspace_uploads WHERE bot_id=?", [body.botId]);
      }
      if (body.type === "item.added" && body.item.kind === "user")
        for (const [index, attachment] of (body.item.attachments ?? []).entries())
          bindUpload.run(body.item.id, index + 1, botId, attachment.path);
      const { seq } = insert.get(body.type, botId, at, commandId, JSON.stringify(body))!;
      const event = { ...body, seq, at } as ChittiEvent;
      if (resolving) before = applyEvent(before, event);
      return event;
    });
  });

  const outbox: { event: ChittiEvent; before: AppState; after: AppState }[] = [];
  let delivering = false;

  function publish(events: ChittiEvent[]) {
    for (const event of events) {
      const before = state;
      state = applyEvent(state, event);
      outbox.push({ event, before, after: state });
    }
    if (delivering) return events;
    delivering = true;
    try {
      for (let frame = outbox.shift(); frame; frame = outbox.shift())
        for (const listener of listeners) listener(frame.event, frame.before, frame.after);
    } finally {
      delivering = false;
    }
    return events;
  }

  return {
    state: () => state,
    noticeLedgerId,
    append: (...bodies: EventBody[]) => publish(write(bodies, null)),
    importHistory: (dated: { at: number; body: EventBody }[]) =>
      publish(
        write(
          dated.map((d) => d.body),
          null,
          dated.map((d) => d.at),
        ),
      ),
    since: (seq: number) => since.all(seq).map(decode),
    writtenSince: (botId: string, seq: number) => Boolean(writtenSince.get(botId, seq)),
    alertCloseThrough: (deviceId: string) => alertThrough.get(deviceId)!.through_seq,
    confirmAlertCloses: (deviceId: string, seq: number) => {
      confirmAlerts.run(deviceId, seq);
    },
    alertEvents: (after: number, through: number) => alertEvents.all(after, through).map(decode),
    holdNotice: (notice: Notice, dueAt: number) => {
      holdNotice.run(notice.key, notice.seq, dueAt, JSON.stringify(notice));
    },
    hasHeldNotice: (key: string) => Boolean(hasHeldNotice.get(key)),
    nextHeldNotice: () => nextHeld.get()!.due_at,
    dueNotices: (through: number) => dueNotices.all(through).map(({ notice }) => JSON.parse(notice) as Notice),
    resolveHeldNotice(
      { key, seq }: Notice,
      outcome?: "released" | "suppressed",
      reminder?: { itemId: string; devices: string[]; dueAt: number },
    ) {
      const events = db.transaction(() => {
        if (!removeHeldNotice.run(key, seq).changes) return null;
        if (reminder) for (const id of reminder.devices) scheduleReminder.run(reminder.itemId, id, reminder.dueAt);
        return outcome ? write([{ type: "notice.resolved", key, noticeSeq: seq, outcome }], null) : [];
      })();
      return events ? (publish(events)[0]?.seq ?? seq) : null;
    },
    scheduleAlertReminder: (itemId: string, deviceId: string, dueAt: number) => {
      scheduleReminder.run(itemId, deviceId, dueAt);
    },
    nextAlertReminder: () => nextReminder.get()!.due_at,
    takeAlertReminders: (through: number) => takeReminders.all(through),
    botItem(botId: string, itemId: string) {
      const bot = state.bots[botId];
      const seq = itemSeq.get(botId, itemId)?.seq;
      if (!bot || !seq || seq <= (bot.createdSeq ?? 0)) return null;
      const row = itemRow.get(seq);
      const event = row && decode(row);
      return event?.type === "item.added" ? event.item : null;
    },
    itemSeq: (botId: string, itemId: string) => itemSeq.get(botId, itemId)?.seq ?? null,
    pastCalls(botId: string, createdSeq: number, before?: number): CallHistoryPage | null {
      const bot = state.bots[botId];
      if (!bot || bot.createdSeq !== createdSeq) return null;
      const ends = callEnds.all(botId, createdSeq, before ?? state.seq + 1);
      const records = ends.slice(0, 20).flatMap(({ id, seq }) => {
        const record = replayCall(bot, callEvents.all(botId, id, createdSeq, seq).map(decode));
        return record ? [record] : [];
      });
      return { createdSeq, records, next: ends.length > 20 ? ends[19]!.seq : null };
    },
    approvals(before: number | undefined, limit: number): ApprovalHistory {
      const rows = approvalHistory.all(before ?? state.seq + 1, limit + 1);
      const records = rows.slice(0, limit).map(({ card, together, ...record }) => ({
        ...record,
        card: JSON.parse(card) as ApprovalCard,
        ...(together === null ? {} : { together }),
      }));
      return {
        records,
        next: rows.length > limit ? (records.at(-1)?.seq ?? null) : null,
        ...(before === undefined ? { weekly: weeklyApprovals.get(now() - WEEK)! } : {}),
      };
    },
    ofTypes: (types: EventBody["type"][], fromAt: number) => byTypeSince.all(JSON.stringify(types), fromAt).map(decode),
    assignmentHistory(botId: string, id?: string, before?: number, limit = 8) {
      const bot = state.bots[botId];
      return bot
        ? assignmentEvents.all(botId, bot.createdSeq ?? 0, id ?? null, before ?? state.seq + 1, limit).map(decode)
        : [];
    },
    botEvents(botId: string, types: readonly EventBody["type"][]) {
      const bot = state.bots[botId];
      if (!bot) return [];
      return byBotSince.all(botId, bot.createdSeq ?? 0, JSON.stringify(types)).map(decode);
    },
    eventsOfType: (types: readonly EventBody["type"][]) =>
      ofType.all(JSON.stringify(types)).map(decode) as ChittiEvent[],
    webhookSeen: (id: string, delivery: string, body: string) =>
      Boolean(webhookDelivery.get(id, delivery) || webhookBody.get(id, body)),
    webhookCount: (routineId: string, after: number) => webhookCount.get(routineId, after)!.count,
    subscribe(listener: (event: ChittiEvent, before: AppState, after: AppState) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    recordUpload(botId: string, path: string, digest: string, size: number) {
      db.run("DELETE FROM workspace_uploads WHERE bot_id=? AND path=?", [botId, path]);
      db.run("INSERT OR REPLACE INTO chat_uploads(bot_id,path,id,digest,size) VALUES(?,?,?,?,?)", [
        botId,
        path,
        crypto.randomUUID(),
        digest,
        size,
      ]);
    },
    registerWorkspaceUpload: (botId: string, path: string, digest: string, size: number) =>
      registerWorkspaceUpload.get(botId, path, crypto.randomUUID(), digest, size)?.id,
    approvalRun: (itemId: string) => approvalRun.get(itemId),
    keepCall: (itemId: string, call: WaitingCall) => {
      db.run("INSERT INTO waiting_calls (item_id, call) VALUES (?, ?)", [itemId, JSON.stringify(call)]);
    },
    waitingCalls: () =>
      db
        .query<{ item_id: string; call: string }, []>("SELECT item_id, call FROM waiting_calls")
        .all()
        .map(({ item_id, call }) => ({ itemId: item_id, call: JSON.parse(call) as WaitingCall })),
    dropCall: (itemId: string) => {
      db.run("DELETE FROM waiting_calls WHERE item_id = ?", [itemId]);
    },
    startApproval: (itemId: string, requestDigest?: string) =>
      startApproval.run(itemId, requestDigest ?? null).changes === 1,
    finishApproval: (itemId: string, result: string | null, error: string | null) => {
      finishApproval.run(result, error, itemId);
    },
    receipt(commandId: string) {
      const r = findReceipt.get(commandId);
      return r ? { ok: r.ok === 1, error: r.error } : null;
    },
    commandEvent(commandId: string) {
      const row = lastCommandEvent.get(commandId);
      return row ? decode(row) : undefined;
    },
    commit(commandId: string, decide: (state: AppState) => EventBody[]) {
      const prior = findReceipt.get(commandId);
      if (prior)
        return prior.ok ? { ok: true as const, events: [] } : { ok: false as const, error: prior.error ?? "rejected" };
      let bodies: EventBody[];
      try {
        bodies = decide(state);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        insertReceipt.run(commandId, 0, message, state.seq, now());
        return { ok: false as const, error: message };
      }
      const events = db.transaction(() => {
        const written = write(bodies, commandId);
        insertReceipt.run(commandId, 1, null, written.at(-1)?.seq ?? state.seq, now());
        return written;
      })();
      return { ok: true as const, events: publish(events) };
    },
    close: () => db.close(true),
  };
}
