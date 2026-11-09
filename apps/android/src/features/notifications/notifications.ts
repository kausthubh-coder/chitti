import type { ChittiClient } from "@chitti/core/client";
import { activityData, activityFor, alertData, alertFor, newAlerts, replyAlertFor } from "@chitti/core/notify.logic";
import type { ChatItem, ChatItemOf } from "@chitti/core/protocol";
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
  if (key === registered && client.getSnapshot().state.devices[device.id]) return;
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
    const data = activityData(activityFor(client.getSnapshot().state));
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
    (card) => {
      const alert = alertFor(client.getSnapshot().state, card.botId, card);
      if (alert) ChittiNotifications?.showAlert(alertData(alert));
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
  onCard: (card: ChatItemOf<"card">) => void,
  onChange: () => void,
  onReply: (item: ChatItem) => void,
) {
  let seq = client.getSnapshot().state.seq;
  const told = new Set<string>();
  let firstSnapshot = true;
  return client.subscribe(() => {
    const { state } = client.getSnapshot();
    if (state.seq === seq) return;
    seq = state.seq;
    if (firstSnapshot) {
      firstSnapshot = false;
      for (const s of Object.values(state.bots)) for (const item of s.items) told.add(item.id);
      return;
    }
    const fresh = newAlerts(state, told, Date.now());
    for (const card of fresh.cards) {
      told.add(card.id);
      onCard(card);
    }
    for (const item of fresh.replies) {
      told.add(item.id);
      onReply(item);
    }
    onChange();
  });
}
