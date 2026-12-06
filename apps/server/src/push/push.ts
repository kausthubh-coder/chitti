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
  startupSeq = log.state().seq,
) {
  const phones = () => Object.values(log.state().devices).filter((d) => d.platform === "android" && d.pushToken);
  async function send(data: Record<string, string>, collapse?: string) {
    if (!fcm) return;
    for (const phone of phones()) {
      const result = await fcm.send(phone.pushToken!, data, collapse).catch(() => "failed" as const);
      if (result === "unregistered" && log.state().devices[phone.id]?.pushToken === phone.pushToken)
        log.append({ type: "device.removed", deviceId: phone.id, reason: "unregistered" });
      if (result === "failed") report("FCM send failed");
    }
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
  function clearCard(botId: string, itemId: string) {
    const card = log.state().cards[itemId];
    if (card && card.type !== "watch")
      send({ chitti_kind: "alert-closed", updated_at: String(Date.now()), bot_id: botId, item_id: itemId });
  }
  for (const event of log.since(startupSeq)) {
    if (event.type !== "card.closed") continue;
    clearCard(event.botId, event.itemId);
    activity();
  }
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
    if (event.type === "card.closed" || event.type === "card.answered") clearCard(event.botId, event.itemId);
    if (event.type === "item.added" && event.item.kind === "card" && needsHim(event.item.card) && !event.item.answer) {
      for (const id of event.item.supersedes ?? []) clearCard(event.item.botId, id);
      const alert = alertFor(log.state(), event.item.botId);
      if (alert) send({ ...alertData(alert), updated_at: String(Date.now()) });
    }
  });
  return {
    enabled: Boolean(fcm),
    stop: off,
    wakePhone: () => send({ chitti_kind: "phone", updated_at: String(Date.now()) }, "chitti-phone"),
  };
}
