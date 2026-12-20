import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ApprovalHistory,
  CallHistoryPage,
  ConnectionsView,
  DeviceEnrollmentCode,
  NativeDevicePairing,
  WebDevices,
} from "@chitti/core/protocol";
import { createChitti } from "../app.ts";
import { labComposio } from "../connections/labComposio.ts";
import { openDeviceStore } from "../devices/deviceStore.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import { seedLab } from "../seed/lab.ts";
import { startHttp } from "./server.ts";
import { trustLocal } from "./whoIs.ts";

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close();
});

const publicOrigin = "https://device.example.test";

function boot() {
  const home = mkdtempSync(join(tmpdir(), "chitti-rest-views-"));
  const accounts = labComposio();
  const chitti = createChitti({
    home,
    accounts,
    harnesses: { claude: new FakeHarness("claude", 5, 0), codex: new FakeHarness("codex", 5, 0) },
    toolsBaseUrl: "http://127.0.0.1:1",
  });
  const devices = openDeviceStore(join(home, "devices.sqlite"), new URL(publicOrigin).hostname);
  const server = startHttp({
    port: 0,
    host: "127.0.0.1",
    version: "test",
    webDist: join(home, "web"),
    chitti,
    whoIs: trustLocal,
    publicIngress: { devices, access: null },
  });
  cleanup.push(async () => {
    await server.stop(true);
    await chitti.close();
    devices.close();
    rmSync(home, { recursive: true, force: true });
  });

  const request = (path: string, init?: RequestInit) => fetch(new URL(path, server.url), init);
  const post = (path: string, body: object, headers?: Record<string, string>) =>
    request(path, {
      method: "POST",
      headers: { "content-type": "application/json", "x-chitti": "1", ...headers },
      body: JSON.stringify(body),
    });
  async function listen() {
    const ws = new WebSocket(new URL("/ws", server.url.href.replace("http:", "ws:")));
    const { promise, resolve } = Promise.withResolvers<void>();
    const messages: unknown[] = [];
    ws.onopen = () =>
      ws.send(JSON.stringify({ type: "hello", after: 0, cardLedger: true, chatsOnOpen: true, timings: true }));
    ws.onmessage = ({ data }) => {
      const message = JSON.parse(String(data));
      if (message.type === "snapshot") resolve();
      if (message.type === "changed") messages.push(message);
    };
    await promise;
    return {
      send: (message: object) => ws.send(JSON.stringify(message)),
      async nextChanged(timeout = 1_000) {
        const deadline = performance.now() + timeout;
        while (messages.length === 0 && performance.now() < deadline) await Bun.sleep(10);
        return messages.shift() ?? null;
      },
    };
  }
  return { home, chitti, request, post, listen };
}

test("older calls page by completion within one bot lifetime and omit silent assistant opens", async () => {
  const { chitti, request } = boot();
  const botId = "inbox";
  const create = { type: "bot.create", id: botId, about: "", apps: [] } as const;
  expect(chitti.dispatch("first", { ...create, apps: [] }).ok).toBe(true);
  const first = chitti.log.state().bots[botId]!.createdSeq!;
  const path = `/api/bots/${botId}/calls?createdSeq=${first}`;
  function add(callId: string, spoken: boolean) {
    chitti.log.append(
      { type: "call.started", botId, callId, from: "you", reason: null, assistant: true },
      { type: "call.answered", botId, callId },
    );
    if (spoken)
      chitti.log.append(
        { type: "call.said", botId, callId, role: "you", text: `Check ${callId}` },
        { type: "call.did", botId, callId, text: "Checked the draft" },
      );
    chitti.log.append({ type: "call.ended", botId, callId, status: "ended" });
  }
  add("silent", false);
  for (let i = 0; i < 25; i++) add(`session-${i}`, true);
  for (let i = 0; i < 310; i++)
    chitti.log.append({ type: "item.added", item: { kind: "note", id: `note-${i}`, botId, at: i, text: "Chat" } });
  expect(chitti.log.state().bots[botId]!.items.some((i) => i.id === "session-0")).toBe(false);
  const response = await request(path);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
  const latest = CallHistoryPage.parse(await response.json());
  expect(latest.records).toHaveLength(20);
  expect(latest.records[0]?.id).toBe("session-24");
  add("new", true);
  const earlier = CallHistoryPage.parse(await (await request(`${path}&before=${latest.next}`)).json());
  expect(earlier.next).toBeNull();
  expect(earlier.records.map((c) => c.id)).toEqual(["session-4", "session-3", "session-2", "session-1", "session-0"]);
  expect(earlier.records.at(-1)).toMatchObject({
    assistant: true,
    status: "ended",
    lines: [{ role: "you", text: "Check session-0" }],
    done: ["Checked the draft"],
  });
  expect((await request(`${path}&before=wrong`)).status).toBe(400);
  expect((await request(`/api/bots/unknown/calls?createdSeq=${first}`)).status).toBe(404);
  expect(chitti.dispatch("delete", { type: "bot.delete", botId }).ok).toBe(true);
  expect(chitti.dispatch("second", { ...create, apps: [] }).ok).toBe(true);
  expect((await request(path)).status).toBe(404);
  const again = await request(`/api/bots/${botId}/calls?createdSeq=${chitti.log.state().bots[botId]!.createdSeq}`);
  expect(CallHistoryPage.parse(await again.json()).records).toEqual([]);
});

test("Connections pushes a successful account reconnect to an open app", async () => {
  const { request, post, listen } = boot();
  const school = async () =>
    ConnectionsView.parse(await (await request("/api/connections")).json())
      .apps.find((app) => app.key === "gmail")
      ?.accounts.find((account) => account.name === "school");
  expect((await school())?.health).toBe("signin");
  const app = await listen();
  const start = await post("/api/connections/accounts", { app: "gmail", name: "school", reconnect: true });
  const { url } = await start.json();
  expect(url).toMatch(/^https:\/\/connect\.example\.test\/authorize\//);
  expect(await app.nextChanged()).toEqual({ type: "changed", views: ["connections"] });
  expect(await app.nextChanged(4000)).toEqual({ type: "changed", views: ["connections"] });
  expect((await school())?.health).toBe("working");
});

function saveSessionCookie(home: string, expiresAt: number | null) {
  const dir = join(home, "browsers", "school", "Default");
  mkdirSync(dir, { recursive: true });
  const cookies = new Database(join(dir, "Cookies"));
  cookies.run(
    "CREATE TABLE cookies(host_key TEXT, name TEXT, is_httponly INTEGER, expires_utc INTEGER, has_expires INTEGER)",
  );
  cookies.run("INSERT INTO cookies VALUES ('github.com', 'user_session', 1, ?, ?)", [
    expiresAt === null ? 0 : (expiresAt + 11_644_473_600_000) * 1_000,
    expiresAt === null ? 0 : 1,
  ]);
  cookies.close();
}

test("Sign Ins pushes when a bot is signed out through the private route", async () => {
  const { home, chitti, request, post, listen } = boot();
  seedLab(chitti.log);
  saveSessionCookie(home, null);
  expect((await (await request("/api/sign-ins")).json()).sessions).toEqual([
    { site: "github.com", bots: [{ botId: "school", expiresAt: null }] },
  ]);
  const app = await listen();
  const result = await post("/api/sign-ins/sign-out", { botId: "school", site: "github.com" });
  expect(await result.json()).toEqual({ ok: true, removed: 1 });
  expect(await app.nextChanged()).toEqual({ type: "changed", views: ["signIns"] });
  expect((await (await request("/api/sign-ins")).json()).sessions).toEqual([]);
});

test("Sign Ins pushes when a saved browser session expires while the app sits open", async () => {
  const { home, chitti, request, listen } = boot();
  seedLab(chitti.log);
  const app = await listen();
  const expiresAt = Date.now() + 1_500;
  saveSessionCookie(home, expiresAt);
  const sessions = async () => (await (await request("/api/sign-ins")).json()).sessions;
  expect(await sessions()).toEqual([{ site: "github.com", bots: [{ botId: "school", expiresAt }] }]);
  expect(await app.nextChanged(3_000)).toEqual({ type: "changed", views: ["signIns"] });
  expect(await sessions()).toEqual([]);
});

test("Usage pushes when an app records a wait and coalesces subsequent writes", async () => {
  const { request, listen } = boot();
  const app = await listen();
  const report = (ms: number) =>
    app.send({
      type: "timings",
      id: crypto.randomUUID(),
      client: "web",
      samples: [{ span: "open", ms }],
    });
  const started = performance.now();
  report(15);
  expect(await app.nextChanged()).toEqual({ type: "changed", views: ["usage"] });
  report(25);
  report(35);
  expect(await app.nextChanged(200)).toBeNull();
  expect(await app.nextChanged(5_500)).toEqual({ type: "changed", views: ["usage"] });
  expect(performance.now() - started).toBeGreaterThanOrEqual(5_000);
  expect((await (await request("/api/usage")).json()).timings).toContainEqual({
    days: 1,
    client: "web",
    route: "local",
    span: "open",
    count: 3,
    median: 25,
    p90: 35,
  });
}, 8_000);

test("Devices pushes after redemption, approval, rename and removal", async () => {
  const { request, post, listen } = boot();
  const app = await listen();
  const code = DeviceEnrollmentCode.parse(await (await post("/api/devices", {})).json()).code;
  const { publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const enrolled = await post(
    "/api/devices/native/enrol",
    { code, name: "My Pixel", publicKey: publicKey.export({ format: "der", type: "spki" }).toString("base64") },
    { "x-chitti-public-origin": publicOrigin },
  );
  const { deviceId, requestId } = NativeDevicePairing.parse(await enrolled.json());
  expect(await app.nextChanged()).toEqual({ type: "changed", views: ["devices"] });
  const view = async () => WebDevices.parse(await (await request("/api/devices")).json());
  const listed = async () => (await view()).devices;
  expect(await listed()).toEqual([]);
  expect((await view()).deviceRequests?.map((device) => device.requestId)).toEqual([requestId]);
  app.send({ type: "command", commandId: crypto.randomUUID(), command: { type: "device.approve", requestId } });
  expect(await app.nextChanged()).toEqual({ type: "changed", views: ["devices"] });
  expect((await view()).deviceRequests).toBeUndefined();
  expect((await listed()).map((device) => device.id)).toEqual([deviceId]);
  const renamed = await request(`/api/devices/${deviceId}`, {
    method: "PATCH",
    headers: { "content-type": "application/json", "x-chitti": "1" },
    body: JSON.stringify({ name: "Travel phone" }),
  });
  expect(renamed.status).toBe(204);
  expect(await app.nextChanged()).toEqual({ type: "changed", views: ["devices"] });
  expect((await listed()).map((device) => device.name)).toEqual(["Travel phone"]);
  const removed = await request(`/api/devices/${deviceId}`, {
    method: "DELETE",
    headers: { "content-type": "application/json", "x-chitti": "1" },
    body: "{}",
  });
  expect(removed.status).toBe(204);
  expect(await app.nextChanged()).toEqual({ type: "changed", views: ["devices"] });
  expect(await listed()).toEqual([]);
});

test("Approvals history pushes when a real approval is decided in another app", async () => {
  const { chitti, request, post, listen } = boot();
  seedLab(chitti.log);
  const card = Object.values(chitti.log.state().cards).find(
    ({ botId, status, card }) => botId === "inbox" && status === "open" && card.type === "approval",
  )!;
  const app = await listen();
  const answer = await post("/api/commands", {
    commandId: crypto.randomUUID(),
    command: { type: "card.answer", botId: card.botId, itemId: card.id, answer: { type: "approve" } },
  });
  expect(await answer.json()).toMatchObject({ ok: true });
  expect(await app.nextChanged()).toEqual({ type: "changed", views: ["approvals"] });
  const history = ApprovalHistory.parse(await (await request("/api/approvals")).json());
  expect(history.records[0]).toMatchObject({ itemId: card.id, result: "approved" });
});

test("Chrome diagnostics show only this bot's recovery steps and clear on deletion", async () => {
  const { chitti, request } = boot();
  seedLab(chitti.log);
  const step = { at: 42, phase: "recovery", outcome: "blocked-after-write", durationMs: 110 } as const;
  chitti.browsers.diagnostics.record("school", step);
  const response = await request("/api/browsers/school/diagnostics");
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(await response.json()).toEqual([
    { ...step, guidance: "Take over and check whether the submission went through. Do not submit again." },
  ]);
  expect(await (await request("/api/browsers/inbox/diagnostics")).json()).toEqual([]);
  chitti.log.append({ type: "bot.deleted", botId: "school" });
  expect((await request("/api/browsers/school/diagnostics")).status).toBe(404);
  expect(chitti.browsers.diagnostics.history("school")).toEqual([]);
});
