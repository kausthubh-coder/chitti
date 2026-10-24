import type { ChittiClient } from "@chitti/core/client";
import { activityFor, alertFor } from "@chitti/core/notify.logic";
import * as Device from "expo-constants";
import { randomUUID } from "expo-crypto";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { ChittiNotifications } from "../../../modules/chitti-notifications";

const DEVICE_KEY = "chitti-device-id";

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
  const perm = await Notifications.requestPermissionsAsync().catch(() => null);
  let pushToken: string | null = null;
  if (perm?.granted) {
    pushToken = await Notifications.getDevicePushTokenAsync()
      .then((t) => String(t.data))
      .catch(() => null);
  }
  const name = String(Device.default.deviceName ?? "Android phone");
  client.send({ type: "device.register", device: { id: deviceId(), name, platform: "android", pushToken } });

  let timer: ReturnType<typeof setTimeout> | null = null;
  const showActivity = () => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      const a = activityFor(client.getSnapshot().state);
      ChittiNotifications?.showActivity(
        strings({
          active: a.active,
          title: a.title,
          chip: a.chip,
          path: a.path,
          ...Object.fromEntries(a.lines.map((l, i) => [`line_${i}`, `${l.status}\t${l.botId}\t${l.text}`])),
        }),
      );
    }, 800);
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
  );
  return () => {
    off();
    offEvents();
  };
}

function onEvents(client: ChittiClient, onCard: (botId: string) => void, onChange: () => void) {
  let seq = client.getSnapshot().state.seq;
  let firstSnapshot = true;
  return client.subscribe(() => {
    const { state } = client.getSnapshot();
    if (state.seq === seq) return;
    if (firstSnapshot) {
      firstSnapshot = false;
      seq = state.seq;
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
    }
    onChange();
  });
}
