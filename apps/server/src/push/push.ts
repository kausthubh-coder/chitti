import {
  activityData,
  activityFor,
  alertData,
  alertFor,
  cardHasAlert,
  messageData,
  missedCallFor,
  type TurnWatch,
  watchFrom,
  watchTurns,
} from "@chitti/core/notify.logic";
import type { Device } from "@chitti/core/protocol";
import type { EventLog } from "../events/eventLog.ts";
import type { FcmSender } from "./fcm.ts";
import { createPresence, type Presence } from "./presence.ts";

export const ACTIVITY_DEBOUNCE_MS = 2500;
const CARD_REMINDER_MS = 60 * 60_000;

type CloseDelivery = {
  retry?: ReturnType<typeof setTimeout>;
  running?: Promise<void>;
};

export function startPush(
  log: EventLog,
  fcm: FcmSender | null,
  report: (line: string) => void = () => {},
  presence: Presence = createPresence(),
) {
  let stopped = false;
  const phones = () => Object.values(log.state().devices).filter((d) => d.platform === "android" && d.pushToken);
  async function sendTo(phone: Device, data: Record<string, string>, collapse?: string) {
    if (!fcm || stopped || !phone.pushToken) return "failed";
    const result = await fcm.send(phone.pushToken, data, collapse).catch(() => "failed" as const);
    if (stopped) return "failed";
    if (result === "unregistered" && log.state().devices[phone.id]?.pushToken === phone.pushToken)
      log.append({ type: "device.removed", deviceId: phone.id, reason: "unregistered" });
    if (result === "failed") report("FCM send failed");
    return result;
  }
  async function send(data: Record<string, string>, collapse?: string) {
    if (!fcm) return false;
    return (await Promise.all(phones().map((phone) => sendTo(phone, data, collapse)))).every(
      (result) => result !== "failed",
    );
  }
  let reminderTimer: ReturnType<typeof setTimeout> | undefined;
  function scheduleNextReminder() {
    if (!fcm || stopped) return;
    clearTimeout(reminderTimer);
    const next = log.nextAlertReminder();
    if (next === null) return;
    reminderTimer = setTimeout(
      () => {
        const now = Date.now();
        for (const { item_id, device_id } of log.takeAlertReminders(now)) {
          const state = log.state();
          const card = state.cards[item_id];
          const phone = state.devices[device_id];
          if (card?.status !== "open" || phone?.platform !== "android" || !phone.pushToken) continue;
          const alert = alertFor(state, card.botId, card);
          if (alert) void sendTo(phone, { ...alertData(alert), updated_at: String(now) });
        }
        scheduleNextReminder();
      },
      Math.max(0, next - Date.now()),
    );
  }
  scheduleNextReminder();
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
  const deliveries = new Map<string, CloseDelivery>();
  let through = log.state().seq;
  async function clearCard(phone: Device, botId: string, itemId: string) {
    if (log.state().cards[itemId]?.type === "watch") return true;
    const result = await sendTo(phone, {
      chitti_kind: "alert-closed",
      updated_at: String(Date.now()),
      bot_id: botId,
      item_id: itemId,
    });
    return result !== "failed";
  }
  function flushCloses(phone: Device) {
    if (!fcm || stopped) return Promise.resolve();
    const delivery = deliveries.get(phone.id) ?? {};
    deliveries.set(phone.id, delivery);
    if (delivery.retry) return Promise.resolve();
    if (delivery.running) return delivery.running;
    const currentPhone = () => log.state().devices[phone.id];
    const active = () => !stopped && currentPhone()?.pushToken === phone.pushToken;
    const drain = async () => {
      if (!active()) return;
      let cursor = log.alertCloseThrough(phone.id);
      while (active() && cursor < through) {
        const next = through;
        for (const event of log.alertEvents(cursor, next)) {
          const sent =
            event.type === "card.closed" || event.type === "card.answered"
              ? await clearCard(phone, event.botId, event.itemId)
              : event.type === "item.added" && event.item.kind === "card"
                ? (
                    await Promise.all((event.item.supersedes ?? []).map((id) => clearCard(phone, event.item.botId, id)))
                  ).every(Boolean)
                : event.type === "routine.run.ended"
                  ? (await sendTo(phone, {
                      chitti_kind: "routine-failed",
                      updated_at: String(event.at),
                      bot_id: event.botId,
                      item_id: event.id,
                      title: "Routine failed",
                      body: "Open Chitti to see what happened.",
                      path: `/b/${event.botId}`,
                    })) !== "failed"
                  : true;
          if (!active()) return;
          if (!sent) {
            delivery.retry = setTimeout(() => {
              delivery.retry = undefined;
              const current = currentPhone();
              if (current?.pushToken) void flushCloses(current);
            }, 5000);
            return;
          }
          log.confirmAlertCloses(phone.id, event.seq);
          activity();
        }
        cursor = next;
        log.confirmAlertCloses(phone.id, cursor);
      }
    };
    delivery.running = Promise.resolve()
      .then(drain)
      .finally(() => {
        delivery.running = undefined;
        const current = currentPhone();
        if (!stopped && current?.pushToken && !delivery.retry && through > log.alertCloseThrough(phone.id))
          void flushCloses(current);
      });
    return delivery.running;
  }
  for (const phone of phones()) void flushCloses(phone);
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
    if (event.type === "device.registered" && event.device.platform === "android" && event.device.pushToken)
      void flushCloses(event.device);
    if (event.type === "device.removed") {
      clearTimeout(deliveries.get(event.deviceId)?.retry);
      deliveries.delete(event.deviceId);
    }
    if (closed || replaced || (event.type === "routine.run.ended" && event.status === "failed")) {
      through = Math.max(through, event.seq);
      for (const phone of phones()) void flushCloses(phone);
    }
    if (
      event.type === "item.added" &&
      event.item.kind === "card" &&
      cardHasAlert(event.item.card) &&
      !event.item.answer
    ) {
      const item = event.item;
      const needsReminder =
        item.card.type === "question" || item.card.type === "approval" || item.card.type === "blocked";
      let reminderAt: number | undefined;
      const show = async (phone: Device) => {
        const state = log.state();
        const card = state.cards[item.id];
        if (stopped || card?.status !== "open") return;
        const alert = alertFor(state, item.botId, item.card.type === "webhook-secret" ? item : undefined);
        if (alert?.itemId !== item.id || state.devices[phone.id]?.pushToken !== phone.pushToken) return;
        const result = await sendTo(phone, { ...alertData(alert), updated_at: String(Date.now()) });
        if (
          result !== "sent" ||
          !needsReminder ||
          card.postedSeq !== event.seq ||
          log.state().cards[item.id]?.status !== "open"
        )
          return;
        reminderAt ??= Date.now() + CARD_REMINDER_MS;
        log.scheduleAlertReminder(item.id, phone.id, reminderAt);
        scheduleNextReminder();
      };
      for (const phone of phones()) {
        if (replaced) void flushCloses(phone).then(() => show(phone));
        else void show(phone);
      }
    }
  });
  return {
    enabled: Boolean(fcm),
    stop() {
      stopped = true;
      for (const delivery of deliveries.values()) clearTimeout(delivery.retry);
      if (timer) clearTimeout(timer);
      clearTimeout(reminderTimer);
      off();
    },
    wakePhone: () => send({ chitti_kind: "phone", updated_at: String(Date.now()) }, "chitti-phone"),
  };
}
