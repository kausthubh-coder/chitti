import { activityFor, alertFor, missedCallFor, replyAlertFor } from "@chitti/core/notify.logic";
import type { EventLog } from "../events/eventLog.ts";
import type { FcmSender } from "./fcm.ts";

export const ACTIVITY_DEBOUNCE_MS = 2500;

export function startPush(log: EventLog, fcm: FcmSender | null, report: (line: string) => void = () => {}) {
  const tokens = () =>
    Object.values(log.state().devices).flatMap((d) => (d.platform === "android" && d.pushToken ? [d.pushToken] : []));
  const dead = new Set<string>();
  async function send(data: Record<string, string>, collapse?: string) {
    if (!fcm) return;
    for (const token of tokens()) {
      if (dead.has(token)) continue;
      const result = await fcm.send(token, data, collapse).catch(() => "failed" as const);
      if (result === "unregistered") dead.add(token);
      if (result === "failed") report("FCM send failed");
    }
  }
  let timer: ReturnType<typeof setTimeout> | null = null;
  const activity = () => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      const a = activityFor(log.state());
      send(
        {
          chitti_kind: "activity",
          updated_at: String(Date.now()),
          active: String(a.active),
          title: a.title,
          chip: a.chip,
          path: a.path,
          ...Object.fromEntries(a.lines.map((l, i) => [`line_${i}`, `${l.status}\t${l.name}\t${l.text}`])),
        },
        "chitti-activity",
      );
    }, ACTIVITY_DEBOUNCE_MS);
  };
  const off = log.subscribe((event) => {
    const reply = event.type === "item.added" ? replyAlertFor(log.state(), event.item) : null;
    if (reply)
      send({
        chitti_kind: "message",
        updated_at: String(Date.now()),
        bot_id: reply.botId,
        item_id: reply.itemId,
        title: reply.title,
        body: reply.body,
        path: reply.path,
      });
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
    if (event.type === "turn.started" || event.type === "turn.ended" || event.type === "card.answered") activity();
    const closed =
      event.type === "card.answered"
        ? log.state().bots[event.botId]?.items.find((i) => i.id === event.itemId)
        : undefined;
    if (event.type === "card.answered" && closed?.kind === "card" && closed.card.type !== "watch")
      send({
        chitti_kind: "alert-closed",
        updated_at: String(Date.now()),
        bot_id: event.botId,
        item_id: event.itemId,
      });
    if (
      event.type === "item.added" &&
      event.item.kind === "card" &&
      event.item.card.type !== "watch" &&
      !event.item.answer
    ) {
      const alert = alertFor(log.state(), event.item.botId);
      if (alert)
        send({
          chitti_kind: "alert",
          updated_at: String(Date.now()),
          alert_id: alert.id,
          bot_id: alert.botId,
          item_id: alert.itemId,
          card_kind: alert.kind,
          title: alert.title,
          body: alert.body,
          path: alert.path,
          approve: String(alert.approve),
        });
      activity();
    }
  });
  return {
    enabled: Boolean(fcm),
    stop: off,
    wakePhone: () => send({ chitti_kind: "phone", updated_at: String(Date.now()) }, "chitti-phone"),
  };
}
