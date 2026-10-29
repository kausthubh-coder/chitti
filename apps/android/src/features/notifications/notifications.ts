import type { ChittiClient } from "@chitti/core/client";
import { activityFor, alertFor, replyAlertFor } from "@chitti/core/notify.logic";
import type { ChatItem } from "@chitti/core/protocol";
import * as Device from "expo-constants";
import { randomUUID } from "expo-crypto";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { AppState as RNAppState } from "react-native";
import { ChittiNotifications } from "../../../modules/chitti-notifications";

const DEVICE_KEY = "chitti-device-id";

let pushToken: string | null = null;
let registered = "";

export function registerThisPhone(client: ChittiClient) {
  const plugins = ChittiNotifications?.phoneReady() ?? [];
  const name = String(Device.default.deviceName ?? "Android phone");
  const device = { id: deviceId(), name, platform: "android" as const, pushToken, plugins };
  const key = JSON.stringify(device);
  if (key === registered) return;
  registered = key;
  client.send({ type: "device.register", device });
}

function deviceId() {
  let id = SecureStore.getItem(DEVICE_KEY);
  if (!id) {
    id = `android-${randomUUID()}`;
    SecureStore.setItem(DEVICE_KEY, id);
  }
  return id;
}

const strings = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, String(v)]));

export async function setupNotifications(client: ChittiClient, server: string) {
  ChittiNotifications?.configure(server, "chitti");
  ChittiNotifications?.phoneConfigure(deviceId());
  const perm = await Notifications.requestPermissionsAsync().catch(() => null);
  if (perm?.granted) {
    pushToken = await Notifications.getDevicePushTokenAsync()
      .then((t) => String(t.data))
      .catch(() => null);
  }
  registered = "";
  registerThisPhone(client);
  ChittiNotifications?.phonePull();
  const appState = RNAppState.addEventListener("change", (s) => s === "active" && registerThisPhone(client));

  let last = "";
  const showActivity = () => {
    const a = activityFor(client.getSnapshot().state);
    const data = strings({
      active: a.active,
      title: a.title,
      chip: a.chip,
      path: a.path,
      ...Object.fromEntries(a.lines.map((l, i) => [`line_${i}`, `${l.status}\t${l.name}\t${l.text}`])),
    });
    const key = JSON.stringify(data);
    if (key === last) return;
    last = key;
    ChittiNotifications?.showActivity(data);
  };
  let ready = false;
  const off = client.subscribe(() => {
    if (!ready && client.getSnapshot().status === "online") {
      ready = true;
      showActivity();
    }
  });
  const offEvents = onEvents(
    client,
    (botId) => {
      const alert = alertFor(client.getSnapshot().state, botId);
      if (alert)
        ChittiNotifications?.showAlert(
          strings({
            chitti_kind: "alert",
            alert_id: alert.id,
            bot_id: alert.botId,
            item_id: alert.itemId,
            card_kind: alert.kind,
            title: alert.title,
            body: alert.body,
            path: alert.path,
            approve: alert.approve,
          }),
        );
    },
    showActivity,
    (item) => {
      const reply = replyAlertFor(client.getSnapshot().state, item);
      if (reply)
        ChittiNotifications?.showMessage(
          strings({
            chitti_kind: "message",
            bot_id: reply.botId,
            item_id: reply.itemId,
            title: reply.title,
            body: reply.body,
            path: reply.path,
          }),
        );
    },
  );
  return () => {
    off();
    offEvents();
    appState.remove();
  };
}

function onEvents(
  client: ChittiClient,
  onCard: (botId: string) => void,
  onChange: () => void,
  onReply: (item: ChatItem) => void,
) {
  let seq = client.getSnapshot().state.seq;
  const replied = new Set<string>();
  let firstSnapshot = true;
  return client.subscribe(() => {
    const { state } = client.getSnapshot();
    if (state.seq === seq) return;
    if (firstSnapshot) {
      firstSnapshot = false;
      seq = state.seq;
      for (const s of Object.values(state.bots)) for (const item of s.items) replied.add(item.id);
      return;
    }
    const before = seq;
    seq = state.seq;
    for (const s of Object.values(state.bots)) {
      const last = s.items.at(-1);
      if (
        last?.kind === "card" &&
        !last.answer &&
        last.card.type !== "watch" &&
        last.at > Date.now() - 60_000 &&
        state.seq > before
      )
        onCard(s.bot.id);
      for (const item of s.items.slice(-3))
        if (item.kind === "bot" && item.replyTo && item.at > Date.now() - 60_000 && !replied.has(item.id)) {
          replied.add(item.id);
          onReply(item);
        }
    }
    onChange();
  });
}
