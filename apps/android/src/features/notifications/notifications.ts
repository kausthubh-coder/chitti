import type { ChittiClient } from "@chitti/core/client";
import * as Device from "expo-constants";
import { randomUUID } from "expo-crypto";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { AppState as RNAppState } from "react-native";
import { ChittiNotifications } from "../../../modules/chitti-notifications";
import { enrollmentServer } from "../../lib/server";

const DEVICE_KEY = "chitti-device-id";

let pushToken: string | null | undefined;
let registered = "";

export function registerThisPhone(client: ChittiClient, server: string) {
  const plugins = ChittiNotifications?.phoneReady() ?? [];
  const name = String(Device.default.deviceName ?? "Android phone");
  const enrollment = enrollmentServer(server);
  const id = notificationDeviceId(server);
  if (!id) return;
  const test = ChittiNotifications?.isTestDevice() === true;
  const known = client.getSnapshot().state.devices[id];
  if (pushToken === undefined && !known) return;
  const token = pushToken === undefined ? known!.pushToken : pushToken;
  const device = { id, name, platform: "android" as const, pushToken: token, plugins, ...(test ? { test } : {}) };
  const key = JSON.stringify(device);
  if (key === registered && known) return;
  registered = key;
  client.send({ type: "device.register", device }).then((receipt) => {
    if (!receipt.ok || !device.pushToken) return;
    const previousId = enrollment ? SecureStore.getItem(DEVICE_KEY) : null;
    const previous = previousId ? client.getSnapshot().state.devices[previousId] : null;
    if (previous && previous.id !== device.id && previous.pushToken === device.pushToken)
      void client.send({ type: "device.remove", deviceId: previous.id });
  });
}

export function notificationDeviceId(server: string) {
  const enrollment = enrollmentServer(server);
  return enrollment ? (ChittiNotifications?.enrolledDevice(enrollment) ?? undefined) : deviceId();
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
  if (!enrollmentServer(server)) ChittiNotifications?.phoneConfigure(deviceId());
  const perm = await Notifications.requestPermissionsAsync().catch(() => null);
  if (perm?.granted) {
    pushToken = await Notifications.getDevicePushTokenAsync()
      .then((t) => String(t.data))
      .catch(() => null);
  }
  pushToken ??= null;
  if (signal.aborted) return;
  registered = "";
  registerThisPhone(client, server);
  ChittiNotifications?.phonePull();
  const appState = RNAppState.addEventListener("change", (s) => s === "active" && registerThisPhone(client, server));

  return () => appState.remove();
}
