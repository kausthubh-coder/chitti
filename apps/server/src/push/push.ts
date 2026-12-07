import { durableNotices, notices, reminderNotice } from "@chitti/core/notices.logic";
import { watchFrom, watchTurns } from "@chitti/core/notify.logic";
import { type Device, type Notice, noticeData } from "@chitti/core/protocol";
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
  const withLedger = (notice: Notice): Notice => ({
    ...notice,
    data: { ...notice.data, ledger_id: log.noticeLedgerId },
  });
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
          const phone = state.devices[device_id];
          if (phone?.platform !== "android" || !phone.pushToken) continue;
          const due = reminderNotice(state, item_id, presence.watching, now);
          if (!due) continue;
          const reminder = withLedger(due);
          presence.notify(reminder, phone.id);
          void sendTo(phone, noticeData(reminder)).then((result) => {
            if (result !== "sent" || stopped) return;
            const card = log.state().cards[item_id];
            if (card && card.remindedAt === undefined)
              log.append({ type: "card.reminded", botId: card.botId, itemId: card.id, remindedAt: now });
          });
        }
        scheduleNextReminder();
      },
      Math.max(0, next - Date.now()),
    );
  }
  scheduleNextReminder();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let liveWaiting: Notice | undefined;
  function publish(notice: Notice, collapse?: string) {
    presence.notify(notice);
    void send(noticeData(notice), collapse);
  }
  function activity(notice: Notice) {
    liveWaiting = notice;
    timer ??= setTimeout(() => {
      timer = undefined;
      const latest = liveWaiting!;
      liveWaiting = undefined;
      publish(latest, "chitti-activity");
    }, ACTIVITY_DEBOUNCE_MS);
  }
  const deliveries = new Map<string, CloseDelivery>();
  let through = log.state().seq;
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
          const sent = (
            await Promise.all(
              durableNotices(event, log.state(), presence.watching).map((notice) =>
                sendTo(phone, noticeData(withLedger(notice))),
              ),
            )
          ).every((result) => result !== "failed");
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
  let turns = watchFrom(log.state());
  const off = log.subscribe((event, before, after) => {
    const seen = watchTurns(turns, event);
    turns = seen.watch;
    const seq = seen.finished ? log.itemSeq(seen.finished.botId, seen.finished.itemId) : null;
    const decided = notices(
      before,
      after,
      event,
      presence.watching,
      seen.finished && seq !== null ? { ...seen.finished, seq } : null,
    );
    if (event.type === "device.registered" && event.device.platform === "android" && event.device.pushToken)
      void flushCloses(event.device);
    if (event.type === "device.removed") {
      clearTimeout(deliveries.get(event.deviceId)?.retry);
      deliveries.delete(event.deviceId);
    }

    for (const next of decided) {
      const notice = withLedger(next);
      if (notice.kind === "live") {
        activity(notice);
        continue;
      }
      const itemId = notice.data.item_id;
      const card = itemId ? log.state().cards[itemId] : undefined;
      const isCard = notice.key.startsWith("card:");
      if (isCard && notice.op !== "close" && card?.status !== "open") continue;
      presence.notify(notice);
      const durable =
        (isCard && notice.op === "close" && event.type !== "bot.deleted") ||
        notice.data.chitti_kind === "routine-failed";
      if (durable) {
        through = Math.max(through, event.seq);
        for (const phone of phones()) void flushCloses(phone);
        continue;
      }
      for (const phone of phones()) {
        const sendNotice = async () => {
          if (log.state().devices[phone.id]?.pushToken !== phone.pushToken) return;
          if (isCard && notice.op !== "close" && log.state().cards[itemId!]?.status !== "open") return;
          const result = await sendTo(phone, noticeData(notice));
          if (
            result !== "sent" ||
            notice.op !== "show" ||
            !isCard ||
            !itemId ||
            card?.postedSeq !== notice.seq ||
            log.state().cards[itemId]?.status !== "open" ||
            (card.type !== "question" && card.type !== "approval" && card.type !== "blocked")
          )
            return;
          log.scheduleAlertReminder(itemId, phone.id, Date.now() + CARD_REMINDER_MS);
          scheduleNextReminder();
        };
        if (isCard && event.type === "item.added" && event.item.kind === "card" && event.item.supersedes?.length)
          void flushCloses(phone).then(sendNotice);
        else void sendNotice();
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
