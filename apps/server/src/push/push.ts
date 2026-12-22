import { botName } from "@chitti/core/bots.logic";
import { noticeFace, noticePush } from "@chitti/core/notices.logic";
import type { AppState, BotNotice, ChittiEvent, Device } from "@chitti/core/protocol";
import type { EventLog } from "../events/eventLog.ts";
import type { Delivery, FcmSender } from "./fcm.ts";
import type { NoticesFeed } from "./notices.ts";

const RETRY_MS = 5_000;
const LONGEST_RETRY_MS = 5 * 60_000;
const LIVE_TEXT_EVERY_MS = 3 * 60_000;
const RINGS: Delivery = { priority: "HIGH", ttl: "300s" };
const ALERTS: Delivery = { priority: "HIGH", ttl: "86400s" };
const REFRESHES: Delivery = { priority: "NORMAL", ttl: "86400s", collapse_key: "chitti-notices" };
const WAKES: Delivery = { ...RINGS, collapse_key: "chitti-phone" };

function callPush(event: ChittiEvent, state: AppState): Record<string, string> | null {
  if (event.type !== "call.started" && event.type !== "call.answered" && event.type !== "call.ended") return null;
  const bot = state.bots[event.botId]?.bot;
  const call = { call_id: event.callId, bot_id: event.botId, seq: String(event.seq), updated_at: String(event.at) };
  const path = `/b/${event.botId}`;
  if (event.type === "call.started")
    return event.from === "bot" && bot
      ? {
          chitti_kind: "call",
          ...call,
          face: JSON.stringify(noticeFace(bot, "calling")),
          title: event.botId,
          body: event.reason ?? "Calling you",
          path,
        }
      : null;
  if (event.type === "call.answered") return { chitti_kind: "call-answered", ...call };
  const missed = state.bots[event.botId]?.items.find((item) => item.id === event.callId);
  return {
    chitti_kind: "call-ended",
    ...call,
    status: event.status,
    ...(bot && missed?.kind === "call" && missed.from === "bot" && missed.status === "missed"
      ? {
          title: `Missed call from ${botName(bot)}`,
          body: missed.reason ?? "Tap to see what it needed",
          path,
        }
      : {}),
  };
}

export function startPush(
  log: EventLog,
  notices: NoticesFeed,
  fcm: FcmSender | null,
  report: (line: string) => void = () => {},
  retryMs = RETRY_MS,
) {
  let stopped = false;
  const retries = new Set<ReturnType<typeof setTimeout>>();
  const phones = () => Object.values(log.state().devices).filter((d) => d.platform === "android" && d.pushToken);

  async function send(phone: Device, data: Record<string, string>, delivery: Delivery) {
    if (!fcm || stopped || !phone.pushToken) return "failed";
    const result = await fcm
      .send(phone.pushToken, { ...data, ledger_id: log.noticeLedgerId }, delivery)
      .catch(() => "failed" as const);
    if (stopped) return "failed";
    if (result === "unregistered" && log.state().devices[phone.id]?.pushToken === phone.pushToken)
      log.append({ type: "device.removed", deviceId: phone.id, reason: "unregistered" });
    if (result === "failed") report("FCM send failed");
    return result;
  }

  async function poke(phone: Device, loud: BotNotice[], attempt = 0) {
    const sent = await Promise.all(
      loud.length
        ? loud.map((bot) => send(phone, noticePush(bot), ALERTS))
        : [send(phone, { chitti_kind: "notices" }, REFRESHES)],
    );
    if (stopped || !fcm || !sent.includes("failed")) return;
    const retry = setTimeout(
      () => {
        retries.delete(retry);
        if (log.state().devices[phone.id]?.pushToken !== phone.pushToken) return;
        const waiting = notices.current().bots.filter((bot) => loud.some(({ botId }) => botId === bot.botId));
        void poke(phone, waiting, attempt + 1);
      },
      Math.min(LONGEST_RETRY_MS, retryMs * 2 ** attempt),
    );
    retries.add(retry);
  }

  const loudTold = new Map<string, number>();
  let told = "";
  let toldAt = 0;
  const offNotices = notices.onChange(({ bots, live }) => {
    const loud = bots.filter(({ botId, loudAt }) => loudAt > (loudTold.get(botId) ?? 0));
    for (const { botId, loudAt } of loud) loudTold.set(botId, loudAt);
    const news = JSON.stringify([bots, live?.startedAt, live?.stops]);
    const onlyLiveText = news === told && !loud.length;
    if (onlyLiveText && Date.now() < toldAt + LIVE_TEXT_EVERY_MS) return;
    told = news;
    toldAt = Date.now();
    for (const phone of phones()) void poke(phone, loud);
  });
  const offEvents = log.subscribe((event, _before, after) => {
    const call = callPush(event, after);
    if (call) for (const phone of phones()) void send(phone, call, RINGS);
  });
  return {
    enabled: Boolean(fcm),
    stop() {
      stopped = true;
      for (const retry of retries) clearTimeout(retry);
      offNotices();
      offEvents();
    },
    async wakePhone() {
      const data = { chitti_kind: "phone", updated_at: String(Date.now()) };
      return (
        Boolean(fcm) &&
        (await Promise.all(phones().map((phone) => send(phone, data, WAKES)))).every((r) => r !== "failed")
      );
    },
  };
}
