import type { ChittiClient } from "@chitti/core/client";
import { activityData, activityFor, alertData, alertFor, newAlerts } from "@chitti/core/notify.logic";
import type { ChatItemOf } from "@chitti/core/protocol";
import * as Device from "expo-constants";
import { randomUUID } from "expo-crypto";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { AppState as RNAppState } from "react-native";
import appConfig from "../../../app.json";
import { ChittiNotifications } from "../../../modules/chitti-notifications";
import { usesDeviceLogin } from "../../lib/server";

const DEVICE_KEY = "chitti-device-id";
const { publicServer, tailscaleServer } = appConfig.expo.extra;

let pushToken: string | null = null;
let registered = "";

export function registerThisPhone(client: ChittiClient, server: string) {
  const plugins = ChittiNotifications?.phoneReady() ?? [];
  const name = String(Device.default.deviceName ?? "Android phone");
  const id = usesDeviceLogin(server) ? ChittiNotifications?.enrolledDevice(server) : deviceId();
  if (!id) return;
  const device = { id, name, platform: "android" as const, pushToken, plugins };
  const key = JSON.stringify(device);
  if (key === registered && client.getSnapshot().state.devices[device.id]) return;
  registered = key;
  client.send({ type: "device.register", device }).then((receipt) => {
    if (!receipt.ok || !device.pushToken) return;
    const previousId =
      server === publicServer
        ? SecureStore.getItem(DEVICE_KEY)
        : server === tailscaleServer
          ? ChittiNotifications?.enrolledDevice(publicServer)
          : null;
    const previous = previousId ? client.getSnapshot().state.devices[previousId] : null;
    if (previous && previous.id !== device.id && previous.pushToken === device.pushToken)
      void client.send({ type: "device.remove", deviceId: previous.id });
  });
}

function deviceId() {
  let id = SecureStore.getItem(DEVICE_KEY);
  if (!id) {
    id = `android-${randomUUID()}`;
    SecureStore.setItem(DEVICE_KEY, id);
  }
  return id;
}

export async function setupNotifications(client: ChittiClient, server: string, signal: AbortSignal) {
  if (!usesDeviceLogin(server)) ChittiNotifications?.phoneConfigure(deviceId());
  const perm = await Notifications.requestPermissionsAsync().catch(() => null);
  if (perm?.granted) {
    pushToken = await Notifications.getDevicePushTokenAsync()
      .then((t) => String(t.data))
      .catch(() => null);
  }
  if (signal.aborted) return;
  registered = "";
  registerThisPhone(client, server);
  ChittiNotifications?.phonePull();
  const appState = RNAppState.addEventListener("change", (s) => s === "active" && registerThisPhone(client, server));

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
  );
  return () => {
    off();
    offEvents();
    appState.remove();
  };
}

function onEvents(client: ChittiClient, onCard: (card: ChatItemOf<"card">) => void, onChange: () => void) {
  let seq = client.getSnapshot().state.seq;
  const told = new Set<string>();
  let firstSnapshot = true;
  return client.subscribe(() => {
    const { state } = client.getSnapshot();
    if (state.seq === seq) return;
    for (const [id, card] of Object.entries(state.cards ?? {})) {
      if (card.type !== "watch" && card.closedSeq !== null && (firstSnapshot || card.closedSeq > seq))
        ChittiNotifications?.cancelAlert?.(id);
    }
    seq = state.seq;
    if (firstSnapshot) {
      firstSnapshot = false;
      for (const s of Object.values(state.bots)) for (const item of s.items) told.add(item.id);
      return;
    }
    for (const card of newAlerts(state, told, Date.now())) {
      told.add(card.id);
      onCard(card);
    }
    onChange();
  });
}
