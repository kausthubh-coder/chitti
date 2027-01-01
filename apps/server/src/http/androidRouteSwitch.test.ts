import { expect, mock, onTestFinished, test } from "bun:test";
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type ChittiClient, type ClientSocket, createClient } from "@chitti/core/client";
import {
  DEVICE_REMOVED_CODE,
  NATIVE_DEVICE_HEADER,
  NativeDeviceChallenge,
  NativeDeviceSession,
} from "@chitti/core/protocol";
import appConfig from "../../../android/app.json";
import { createChitti } from "../app.ts";
import { openDeviceStore } from "../devices/deviceStore.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import { startPush } from "../push/push.ts";
import { startHttp } from "./server.ts";
import { trustLocal } from "./whoIs.ts";

const { publicServer } = appConfig.expo.extra;
const tailscaleServer = "https://chitti.tail0000.ts.net";
const pushToken = "fixture-push-address";
let enrolledId: string | null = null;
const storage = new Map<string, string>();

mock.module("expo-constants", () => ({
  default: { deviceName: "Fixture Pixel", expoConfig: { extra: { tailscaleServer } } },
}));
mock.module("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
mock.module("expo-notifications", () => ({
  requestPermissionsAsync: async () => ({ granted: true }),
  getDevicePushTokenAsync: async () => ({ data: pushToken }),
}));
mock.module("expo-secure-store", () => ({
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => storage.set(key, value),
}));
mock.module("react-native", () => ({ AppState: { addEventListener: () => ({ remove() {} }) } }));
mock.module("../../../android/modules/chitti-notifications/index.ts", () => ({
  ChittiNotifications: {
    enrolledDevice: () => enrolledId,
    deviceRemoved: () => false,
    phoneConfigure() {},
    phonePull() {},
    phoneReady: () => [],
    isTestDevice: () => false,
    showActivity() {},
    showAlert() {},
  },
}));

const androidNotifications = new URL("../../../android/src/features/notifications/notifications.ts", import.meta.url);
const {
  setupNotifications,
}: {
  setupNotifications(client: ChittiClient, server: string, signal: AbortSignal): Promise<(() => void) | undefined>;
} = await import(androidNotifications.href);

test("removing the enrolled phone stops its alerts after it switches to Tailscale", async () => {
  const home = mkdtempSync(join(tmpdir(), "chitti-device-route-review-"));
  onTestFinished(() => rmSync(home, { recursive: true, force: true }));
  const chitti = createChitti({
    noticeGraceMs: 1,
    home,
    toolsBaseUrl: "http://127.0.0.1:1",
    harnesses: { claude: new FakeHarness("claude", 5) },
  });
  onTestFinished(() => chitti.close());
  expect(chitti.dispatch(crypto.randomUUID(), { type: "bot.create", id: "inbox", job: "", apps: [] }).ok).toBe(true);
  const devices = openDeviceStore(join(home, "devices.sqlite"), new URL(publicServer).hostname);
  onTestFinished(devices.close);
  const enrollment = devices.beginEnrollment(devices.issueCode().code);
  if (!enrollment || enrollment.limited) throw new Error("Fixture enrollment expired");
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const pending = devices.requestNative(
    enrollment.hash,
    "",
    "Fixture Pixel",
    publicKey.export({ format: "der", type: "spki" }),
    "cloudflare",
  );
  if (!pending || !devices.decideNative(pending.requestId, true)) throw new Error("Fixture enrollment failed");
  const id = pending.requestId;
  enrolledId = id;
  const { token } = devices.signInNative(id);
  const alerts: string[] = [];
  const push = startPush(chitti.log, chitti.notices, {
    project: "fixture",
    async send(address, data) {
      if (address === pushToken && data.bot_id) alerts.push(data.short!);
      return "sent";
    },
  });
  onTestFinished(push.stop);
  const server = startHttp({
    port: 0,
    host: "127.0.0.1",
    webDist: join(home, "web"),
    version: "review",
    chitti,
    whoIs: trustLocal,
    publicIngress: { devices, access: null },
  });
  onTestFinished(() => server.stop(true));

  async function connect(origin: string, headers: Record<string, string> = {}) {
    const url = new URL("/ws", server.url).href.replace(/^http/, "ws");
    const Socket = WebSocket as unknown as new (
      url: string,
      options: { headers: Record<string, string> },
    ) => ClientSocket;
    const closed = Promise.withResolvers<number | undefined>();
    const client = createClient({
      url,
      socket: (address) => new Socket(address, { headers }),
      onSocketClose: closed.resolve,
    });
    onTestFinished(client.close);
    const pending: ReturnType<ChittiClient["send"]>[] = [];
    const cleanup = await setupNotifications(
      {
        ...client,
        send: (command) => {
          const result = client.send(command);
          pending.push(result);
          return result;
        },
      },
      origin,
      new AbortController().signal,
    );
    if (cleanup) onTestFinished(cleanup);
    for (const receipt of pending) expect((await receipt).ok).toBe(true);
    return {
      closed: closed.promise,
      close() {
        cleanup?.();
        client.close();
      },
    };
  }

  const publicClient = await connect(publicServer, {
    "x-chitti-public-origin": publicServer,
    [NATIVE_DEVICE_HEADER]: token,
  });
  expect(chitti.log.state().devices[id]?.pushToken === pushToken).toBe(true);
  publicClient.close();
  const post = (path: string, body: unknown) =>
    fetch(new URL(path, server.url), {
      method: "POST",
      headers: { "content-type": "application/json", [NATIVE_DEVICE_HEADER]: "renew" },
      body: JSON.stringify(body),
    });
  const challenge = NativeDeviceChallenge.parse(
    await (await post("/api/devices/native/challenge", { deviceId: id })).json(),
  );
  const signature = sign("sha256", Buffer.from(challenge.challenge, "base64"), privateKey).toString("base64");
  const tailscaleSession = NativeDeviceSession.parse(
    await (
      await post("/api/devices/native/session", { deviceId: id, challenge: challenge.challenge, signature })
    ).json(),
  );
  const headers = { [NATIVE_DEVICE_HEADER]: tailscaleSession.token };
  const tailscaleClient = await connect(tailscaleServer, headers);
  const get = () => fetch(new URL("/api/me", server.url), { headers });
  expect(await (await get()).json()).toEqual({ user: "local" });
  expect(Object.keys(chitti.log.state().devices)).toEqual([id]);

  function postSetup(id: string) {
    chitti.log.append({
      type: "item.added",
      item: {
        kind: "card",
        id,
        botId: "inbox",
        at: Date.now(),
        answer: null,
        card: {
          type: "webhook-secret",
          routineId: "routine",
          webhookId: "hook",
          url: "https://fixture.test/webhooks/hook",
        },
      },
    });
  }

  postSetup("before-removal");
  await Bun.sleep(100);
  expect(alerts).toEqual(["needs you"]);
  const removed = await fetch(new URL(`/api/devices/${id}`, server.url), {
    method: "DELETE",
    headers: { "content-type": "application/json", "x-chitti": "1" },
    body: "{}",
  });
  expect(removed.status).toBe(204);
  expect(devices.has(id)).toBe(false);
  expect(await tailscaleClient.closed).toBe(DEVICE_REMOVED_CODE);
  const rejected = await get();
  expect(rejected.status).toBe(401);
  expect(await rejected.json()).toEqual({ error: "device_removed" });
  postSetup("after-removal");
  await Bun.sleep(100);
  expect(alerts).toEqual(["needs you"]);
});
