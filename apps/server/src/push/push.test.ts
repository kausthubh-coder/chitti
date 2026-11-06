import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Card } from "@chitti/core/protocol";
import { openEventLog } from "../events/eventLog.ts";
import { ACTIVITY_DEBOUNCE_MS, startPush } from "./push.ts";

test("a bot reacting to his message stays silent; a bot replying to it buzzes his phone", async () => {
  const log = openEventLog(join(mkdtempSync(join(tmpdir(), "chitti-push-")), "e.sqlite"));
  log.append({
    type: "bot.created",
    bot: {
      id: "inbox",
      color: "orange",
      blob: 2,
      about: "",
      task: "",
      apps: [],
      skills: [],

      createdAt: 0,
    },
  });
  log.append({
    type: "device.registered",
    device: { id: "android-1234", name: "Pixel", platform: "android", pushToken: "tok", at: 0 },
  });
  log.append({ type: "item.added", item: { kind: "user", id: "u1", botId: "inbox", at: 1, text: "Clear promos" } });
  const sent: Record<string, string>[] = [];
  const push = startPush(log, {
    project: "test",
    send: async (_token, data) => {
      sent.push(data);
      return "sent";
    },
  });

  log.append({ type: "reaction.set", botId: "inbox", itemId: "u1", by: "inbox", emoji: "👍" });
  await Bun.sleep(10);
  expect(sent).toEqual([]);

  log.append({
    type: "item.added",
    item: {
      kind: "bot",
      id: "m1",
      botId: "inbox",
      at: 2,
      text: "Cleared 40.",
      harness: "codex",
      replyTo: { id: "u1", from: "you", text: "Clear promos" },
    },
  });
  await Bun.sleep(10);
  expect(sent).toEqual([
    {
      chitti_kind: "message",
      updated_at: expect.any(String),
      bot_id: "inbox",
      item_id: "m1",
      title: "inbox replied to you",
      body: "Re: “Clear promos”",
      path: "/b/inbox",
    },
  ]);
  push.stop();
  log.close();
});

test("a bot calling rings his phone with its reason and look; answering or hanging up stops the ring", async () => {
  const log = openEventLog(join(mkdtempSync(join(tmpdir(), "chitti-push-")), "e.sqlite"));
  log.append({
    type: "bot.created",
    bot: { id: "infra", color: "teal", blob: 1, about: "", task: "", apps: [], skills: [], createdAt: 0 },
  });
  log.append({
    type: "device.registered",
    device: { id: "android-1234", name: "Pixel", platform: "android", pushToken: "tok", at: 0 },
  });
  const sent: Record<string, string>[] = [];
  const push = startPush(log, {
    project: "test",
    send: async (_token, data) => {
      sent.push(data);
      return "sent";
    },
  });

  log.append({ type: "call.started", botId: "infra", callId: "c1", from: "you", reason: null });
  log.append({
    type: "call.started",
    botId: "infra",
    callId: "c2",
    from: "bot",
    reason: "Your site's down. I can roll back.",
  });
  log.append({ type: "call.answered", botId: "infra", callId: "c2" });
  log.append({ type: "call.ended", botId: "infra", callId: "c2", status: "ended" });
  await Bun.sleep(10);
  expect(sent.filter((d) => d.chitti_kind?.startsWith("call"))).toEqual([
    {
      chitti_kind: "call",
      updated_at: expect.any(String),
      call_id: "c2",
      bot_id: "infra",
      bot_color: "teal",
      bot_blob: "1",
      title: "infra",
      body: "Your site's down. I can roll back.",
      path: "/b/infra",
    },
    { chitti_kind: "call-answered", updated_at: expect.any(String), call_id: "c2", bot_id: "infra" },
    { chitti_kind: "call-ended", updated_at: expect.any(String), call_id: "c2", bot_id: "infra", status: "ended" },
  ]);
  push.stop();
  log.close();
});

test("a bot call he doesn't pick up leaves a missed call on his phone; one he declines just stops ringing", async () => {
  const log = openEventLog(join(mkdtempSync(join(tmpdir(), "chitti-push-")), "e.sqlite"));
  log.append({
    type: "bot.created",
    bot: { id: "infra", name: "Ops", color: "teal", blob: 1, about: "", task: "", apps: [], skills: [], createdAt: 0 },
  });
  log.append({
    type: "device.registered",
    device: { id: "android-1234", name: "Pixel", platform: "android", pushToken: "tok", at: 0 },
  });
  const sent: Record<string, string>[] = [];
  const push = startPush(log, {
    project: "test",
    send: async (_token, data) => {
      sent.push(data);
      return "sent";
    },
  });

  log.append({ type: "call.started", botId: "infra", callId: "c1", from: "bot", reason: "Your site's down." });
  log.append({ type: "call.ended", botId: "infra", callId: "c1", status: "missed" });
  log.append({ type: "call.started", botId: "infra", callId: "c2", from: "bot", reason: "Still down." });
  log.append({ type: "call.ended", botId: "infra", callId: "c2", status: "declined" });
  await Bun.sleep(10);
  expect(sent.filter((d) => d.chitti_kind === "call-ended")).toEqual([
    {
      chitti_kind: "call-ended",
      updated_at: expect.any(String),
      call_id: "c1",
      bot_id: "infra",
      status: "missed",
      title: "Missed call from Ops",
      body: "Your site's down.",
      path: "/b/infra",
    },
    { chitti_kind: "call-ended", updated_at: expect.any(String), call_id: "c2", bot_id: "infra", status: "declined" },
  ]);
  push.stop();
  log.close();
});

test("a card closing for any reason takes its alert off his phone; a browser tile never alerted, so it sends nothing", async () => {
  const log = openEventLog(join(mkdtempSync(join(tmpdir(), "chitti-push-")), "e.sqlite"));
  log.append({
    type: "bot.created",
    bot: { id: "school", color: "blue", blob: 0, about: "", task: "", apps: [], skills: [], createdAt: 0 },
  });
  log.append({
    type: "device.registered",
    device: { id: "android-1234", name: "Pixel", platform: "android", pushToken: "tok", at: 0 },
  });
  const sent: Record<string, string>[] = [];
  const push = startPush(log, {
    project: "test",
    send: async (_token, data) => {
      sent.push(data);
      return "sent";
    },
  });
  const card = (id: string, card: Card) =>
    log.append({ type: "item.added", item: { kind: "card", id, botId: "school", at: 1, card, answer: null } });
  card("b1", { type: "blocked", reason: "Type your Cengage password.", screen: "tab", target: null });
  card("w1", { type: "watch", screen: "tab", target: null, note: "Browsing in its own Chrome" });
  log.append({ type: "card.answered", botId: "school", itemId: "b1", answer: { type: "dismissed" } });
  log.append({ type: "card.answered", botId: "school", itemId: "w1", answer: { type: "dismissed" } });
  await Bun.sleep(10);
  expect(sent.filter((d) => d.chitti_kind?.startsWith("alert")).map((d) => [d.chitti_kind, d.item_id])).toEqual([
    ["alert", "b1"],
    ["alert-closed", "b1"],
  ]);
  push.stop();
  log.close();
});

test("the live card follows what a bot is doing as its steps come in, and an unchanged card is not sent again", async () => {
  const log = openEventLog(join(mkdtempSync(join(tmpdir(), "chitti-push-")), "e.sqlite"));
  log.append({
    type: "bot.created",
    bot: { id: "school", color: "blue", blob: 0, about: "", task: "", apps: [], skills: [], createdAt: 0 },
  });
  log.append({
    type: "device.registered",
    device: { id: "android-1234", name: "Pixel", platform: "android", pushToken: "tok", at: 0 },
  });
  const sent: Record<string, string>[] = [];
  const push = startPush(log, {
    project: "test",
    send: async (_token, data) => {
      sent.push(data);
      return "sent";
    },
  });
  log.append({ type: "turn.started", botId: "school", turnId: "t1", harness: "claude" });
  log.append({
    type: "item.added",
    item: { kind: "steps", id: "s1", botId: "school", at: Date.now() + 1000, open: true, steps: [] },
  });
  log.append({
    type: "steps.updated",
    botId: "school",
    itemId: "s1",
    open: true,
    steps: [{ kind: "browse", title: "Finding Problem Set 4 on Moodle" }],
  });
  await Bun.sleep(ACTIVITY_DEBOUNCE_MS + 100);
  log.append({ type: "bot.updated", botId: "school", patch: { task: "" } });
  await Bun.sleep(ACTIVITY_DEBOUNCE_MS + 100);
  expect(sent.filter((d) => d.chitti_kind === "activity").map((d) => [d.title, d.text, d.chip, d.face_0])).toEqual([
    ["school is browsing…", "Finding Problem Set 4 on Moodle…", "school", "blue\t0\twork"],
  ]);
  push.stop();
  log.close();
}, 10_000);

test("a token FCM calls unregistered removes its device, and it stays removed after a restart", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "chitti-push-")), "e.sqlite");
  const log = openEventLog(path);
  log.append({
    type: "device.registered",
    device: { id: "android-real-phone", name: "Pixel 9", platform: "android", pushToken: "live-tok", at: 1 },
  });
  log.append({
    type: "device.registered",
    device: { id: "android-emulator-1", name: "sdk_gphone64", platform: "android", pushToken: "dead-tok", at: 2 },
  });
  const tried: string[] = [];
  const fcm = {
    project: "test",
    send: async (token: string) => {
      tried.push(token);
      return token === "dead-tok" ? ("unregistered" as const) : ("sent" as const);
    },
  };
  const push = startPush(log, fcm);
  await push.wakePhone();
  expect(tried).toEqual(["live-tok", "dead-tok"]);
  expect(Object.keys(log.state().devices)).toEqual(["android-real-phone"]);
  push.stop();
  log.close();

  const reopened = openEventLog(path);
  const again = startPush(reopened, fcm);
  tried.length = 0;
  await again.wakePhone();
  expect(tried).toEqual(["live-tok"]);
  again.stop();
  reopened.close();
});

test("a phone that registered a fresh token while the old one was failing keeps its device", async () => {
  const log = openEventLog(join(mkdtempSync(join(tmpdir(), "chitti-push-")), "e.sqlite"));
  const device = { id: "android-real-phone", name: "Pixel 9", platform: "android" as const, at: 1 };
  log.append({ type: "device.registered", device: { ...device, pushToken: "old-tok" } });
  const push = startPush(log, {
    project: "test",
    send: async () => {
      log.append({ type: "device.registered", device: { ...device, pushToken: "new-tok", at: 2 } });
      return "unregistered";
    },
  });
  await push.wakePhone();
  expect(log.state().devices["android-real-phone"]?.pushToken).toBe("new-tok");
  push.stop();
  log.close();
});
