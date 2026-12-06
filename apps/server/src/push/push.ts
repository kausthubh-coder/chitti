import { needsHim } from "@chitti/core/chat.logic";
import {
  activityData,
  activityFor,
  alertData,
  alertFor,
  messageData,
  missedCallFor,
  type TurnWatch,
  watchFrom,
  watchTurns,
} from "@chitti/core/notify.logic";
import type { EventLog } from "../events/eventLog.ts";
import type { FcmSender } from "./fcm.ts";
import { createPresence, type Presence } from "./presence.ts";

export const ACTIVITY_DEBOUNCE_MS = 2500;

export function startPush(
  log: EventLog,
  fcm: FcmSender | null,
  report: (line: string) => void = () => {},
  presence: Presence = createPresence(),
) {
  let stopped = false;
  const phones = () => Object.values(log.state().devices).filter((d) => d.platform === "android" && d.pushToken);
  async function send(data: Record<string, string>, collapse?: string) {
    if (!fcm) return false;
    let sent = true;
    for (const phone of phones()) {
      const result = await fcm.send(phone.pushToken!, data, collapse).catch(() => "failed" as const);
      if (stopped) return false;
      if (result === "unregistered" && log.state().devices[phone.id]?.pushToken === phone.pushToken)
        log.append({ type: "device.removed", deviceId: phone.id, reason: "unregistered" });
      if (result === "failed") {
        sent = false;
        report("FCM send failed");
      }
    }
    return sent;
  }
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastActivity = "";
  const activity = () => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      const data = activityData(activityFor(log.state()));
      const key = JSON.stringify(data);
      if (key === lastActivity) return;
      lastActivity = key;
      send({ ...data, updated_at: String(Date.now()) }, "chitti-activity");
    }, ACTIVITY_DEBOUNCE_MS);
  };
  let closeRetry: ReturnType<typeof setTimeout> | undefined;
  let drainingCloses: Promise<void> | null = null;
  let through = log.state().seq;
  function clearCard(botId: string, itemId: string) {
    if (log.state().cards[itemId]?.type === "watch") return Promise.resolve(true);
    return send({ chitti_kind: "alert-closed", updated_at: String(Date.now()), bot_id: botId, item_id: itemId });
  }
  function flushCloses() {
    if (!fcm || stopped) return Promise.resolve();
    if (drainingCloses) return drainingCloses;
    const drain = async () => {
      let cursor = log.alertCloseThrough();
      while (!stopped && cursor < through) {
        const next = through;
        for (const event of log.alertCloses(cursor, next)) {
          const sent =
            event.type === "card.closed" || event.type === "card.answered"
              ? await clearCard(event.botId, event.itemId)
              : event.type === "item.added" && event.item.kind === "card"
                ? (await Promise.all((event.item.supersedes ?? []).map((id) => clearCard(event.item.botId, id)))).every(
                    Boolean,
                  )
                : true;
          if (stopped) return;
          if (!sent) {
            closeRetry ??= setTimeout(() => {
              closeRetry = undefined;
              void flushCloses();
            }, 5000);
            return;
          }
          cursor = event.seq;
          log.confirmAlertCloses(cursor);
          activity();
        }
        cursor = next;
        log.confirmAlertCloses(cursor);
      }
    };
    drainingCloses = Promise.resolve()
      .then(drain)
      .finally(() => {
        drainingCloses = null;
        if (!stopped && !closeRetry && through > log.alertCloseThrough()) void flushCloses();
      });
    return drainingCloses;
  }
  void flushCloses();
  let turns: TurnWatch = watchFrom(log.state());
  const off = log.subscribe((event) => {
    const seen = watchTurns(turns, event);
    turns = seen.watch;
    const seq = seen.finished ? log.itemSeq(seen.finished.botId, seen.finished.itemId) : null;
    if (seen.finished && seq !== null && !presence.watching(seen.finished.botId)) {
      const data = { ...messageData(log.state(), seen.finished, seq), updated_at: String(Date.now()) };
      presence.notify(data);
      send(data);
    }
    if (event.type === "call.started" && event.from === "bot") {
      const bot = log.state().bots[event.botId]?.bot;
      send({
        chitti_kind: "call",
        updated_at: String(Date.now()),
        call_id: event.callId,
        bot_id: event.botId,
        bot_color: bot?.color ?? "blue",
        bot_blob: String(bot?.blob ?? 0),
        title: event.botId,
        body: event.reason ?? "Calling you",
        path: `/b/${event.botId}`,
      });
    }
    if (event.type === "call.answered")
      send({
        chitti_kind: "call-answered",
        updated_at: String(Date.now()),
        call_id: event.callId,
        bot_id: event.botId,
      });
    if (event.type === "call.ended")
      send({
        chitti_kind: "call-ended",
        updated_at: String(Date.now()),
        call_id: event.callId,
        bot_id: event.botId,
        status: event.status,
        ...missedCallFor(log.state(), event.botId, event.callId),
      });
    if (
      event.type === "turn.started" ||
      event.type === "turn.ended" ||
      event.type === "card.answered" ||
      event.type === "card.closed" ||
      event.type === "steps.updated" ||
      event.type === "item.added" ||
      event.type === "bot.updated" ||
      event.type === "handoff.answered" ||
      event.type === "handoff.closed"
    )
      activity();
    const closed = event.type === "card.closed" || event.type === "card.answered";
    const replaced = event.type === "item.added" && event.item.kind === "card" && !!event.item.supersedes?.length;
    if (closed || replaced) {
      through = Math.max(through, event.seq);
      void flushCloses();
    }
    if (event.type === "item.added" && event.item.kind === "card" && needsHim(event.item.card) && !event.item.answer) {
      const botId = event.item.botId;
      const id = event.item.id;
      const show = () => {
        if (stopped || log.state().cards[id]?.status !== "open") return;
        const alert = alertFor(log.state(), botId);
        if (alert?.itemId === id) void send({ ...alertData(alert), updated_at: String(Date.now()) });
      };
      if (replaced) void flushCloses().then(show);
      else show();
    }
  });
  return {
    enabled: Boolean(fcm),
    stop() {
      stopped = true;
      clearTimeout(closeRetry);
      if (timer) clearTimeout(timer);
      off();
    },
    wakePhone: () => send({ chitti_kind: "phone", updated_at: String(Date.now()) }, "chitti-phone"),
  };
}
