import { expect, jest, onTestFinished, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { latestNotices } from "@chitti/core/notices.logic";
import type { Card } from "@chitti/core/protocol";
import { noticeData } from "@chitti/core/protocol";
import { createChitti } from "../app.ts";
import { type EventLog, openEventLog } from "../events/eventLog.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import { createPresence, PRESENCE_TTL_MS } from "./presence.ts";
import { startPush } from "./push.ts";

const question: Card = { type: "question", prompt: "Which day?", options: [{ key: "A", label: "Monday" }] };

function pushRig(now: () => number = Date.now) {
  const log = openEventLog(join(mkdtempSync(join(tmpdir(), "chitti-push-")), "e.sqlite"));
  log.append({
    type: "bot.created",
    bot: {
      id: "inbox",
      name: "Postie",
      color: "orange",
      blob: 2,
      job: "",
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
  const sent: Record<string, string>[] = [];
  const overSocket: Record<string, string>[] = [];
  const presence = createPresence(now);
  presence.onNotify((notice) => {
    if (notice.kind === "message") overSocket.push(noticeData(notice));
  });
  const push = startPush(
    log,
    {
      project: "test",
      send: async (_token, data) => {
        sent.push(data);
        return "sent";
      },
    },
    () => {},
    presence,
    1,
  );
  const messages = () => sent.filter((d) => d.chitti_kind === "message");
  const alerts = () => sent.filter((d) => d.chitti_kind === "alert").map((d) => d.item_id);
  const said = (id: string, text: string, replyTo?: { id: string; from: string; text: string }) =>
    log.append({
      type: "item.added",
      item: {
        kind: "bot",
        id,
        botId: "inbox",
        at: Date.now(),
        text,
        harness: "claude",
        ...(replyTo ? { replyTo } : {}),
      },
    });
  const turn = (turnId: string) => log.append({ type: "turn.started", botId: "inbox", turnId, harness: "claude" });
  const ended = (turnId: string, status: "completed" | "interrupted" = "completed") =>
    log.append({ type: "turn.ended", botId: "inbox", turnId, status });
  const done = () => {
    push.stop();
    log.close();
  };
  return { log, presence, messages, alerts, overSocket, said, turn, ended, done };
}

const addedSeq = (log: EventLog, itemId: string) =>
  log.since(0).find((e) => e.type === "item.added" && e.item.id === itemId)!.seq;

const message = (log: EventLog, itemId: string) => ({
  chitti_kind: "message",
  updated_at: expect.any(String),
  bot_id: "inbox",
  item_id: itemId,
  bot_name: "Postie",
  seq: String(addedSeq(log, itemId)),
  key: "message:inbox",
  ledger_id: log.noticeLedgerId,
  op: "show",
  loud: "true",
});

test("AwayHearsDone: a bot finishing its work while he's away buzzes his phone once, saying only who and which message", async () => {
  const rig = pushRig();
  rig.log.append({ type: "item.added", item: { kind: "user", id: "u1", botId: "inbox", at: 1, text: "Clear promos" } });
  rig.turn("t1");
  rig.log.append({ type: "reaction.set", botId: "inbox", itemId: "u1", by: "inbox", emoji: "👍" });
  rig.said("m1", "On it.");
  rig.said("m2", "Cleared 40 promos from Amazon and Target.");
  await Bun.sleep(10);
  expect(rig.messages()).toEqual([]);
  rig.ended("t1");
  await Bun.sleep(10);
  expect(rig.messages()).toEqual([message(rig.log, "m2")]);
  expect(rig.overSocket).toEqual([message(rig.log, "m2")]);
  expect(JSON.stringify(rig.messages())).not.toContain("Cleared");
  rig.done();
});

test("OneNotificationPerItem: a reply to his message buzzes once, when the turn ends, not also when it lands", async () => {
  const rig = pushRig();
  rig.turn("t1");
  rig.said("m1", "Cleared 40.", { id: "u1", from: "you", text: "Clear promos" });
  await Bun.sleep(10);
  expect(rig.messages()).toEqual([]);
  rig.ended("t1");
  await Bun.sleep(10);
  expect(rig.messages()).toEqual([message(rig.log, "m1")]);
  rig.done();
});

test("OneBuzzPerTurn: a turn that leaves a card waiting on him buzzes once, for the card, not again for its message", async () => {
  const rig = pushRig();
  rig.turn("t1");
  rig.log.append({
    type: "item.added",
    item: {
      kind: "card",
      id: "c1",
      botId: "inbox",
      at: Date.now(),
      answer: null,
      card: { type: "question", prompt: "Unsubscribe from which?", options: [{ key: "a", label: "Gap" }] },
    },
  });
  rig.said("m1", "The question is up for him.");
  rig.ended("t1");
  await Bun.sleep(10);
  expect(rig.messages()).toEqual([]);
  expect(rig.alerts()).toEqual(["c1"]);
  rig.done();
});

test("a webhook setup card sends its own alert to the registered phones", async () => {
  const rig = pushRig();
  onTestFinished(rig.done);
  rig.log.append({
    type: "device.registered",
    device: { id: "android-5678", name: "Other phone", platform: "android", pushToken: "other-token", at: 0 },
  });
  rig.log.append({
    type: "item.added",
    item: {
      kind: "card",
      id: "setup",
      botId: "inbox",
      at: Date.now(),
      answer: null,
      card: {
        type: "webhook-secret",
        routineId: "routine",
        webhookId: "hook",
        url: "https://chitti.test/webhooks/hook",
      },
    },
  });
  await Bun.sleep(10);
  expect(rig.alerts()).toEqual(["setup", "setup"]);
});

test("a card records its first confirmed hourly reminder across phones and restarts", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "chitti-reminder-")), "e.sqlite");
  const log = openEventLog(path);
  const now = Date.now();
  for (const id of ["inbox", "school"]) {
    log.append({
      type: "bot.created",
      bot: { id, color: "blue", blob: 0, job: "", task: "", apps: [], skills: [], createdAt: now },
    });
  }
  for (const id of ["test-phone-one", "test-phone-two"]) {
    log.append({
      type: "device.registered",
      device: { id, name: id, platform: "android", pushToken: id, at: now },
    });
  }
  for (const id of ["confirmed", "failed", "watching", "closed"]) {
    log.append({
      type: "item.added",
      item: {
        kind: "card",
        id,
        botId: id === "watching" ? "school" : "inbox",
        at: now - 3_600_000,
        answer: id === "closed" ? { type: "option", key: "a" } : null,
        card: {
          type: "question",
          prompt: "Which folder?",
          options: [
            { key: "a", label: "Promos" },
            { key: "b", label: "Work" },
          ],
        },
      },
    });
    for (const phone of ["test-phone-one", "test-phone-two"]) log.scheduleAlertReminder(id, phone, now);
  }
  expect(log.state().cards.confirmed?.remindedAt).toBeUndefined();
  const sent: Record<string, string>[] = [];
  const projected = Promise.withResolvers<void>();
  log.subscribe((event) => {
    if (event.type === "card.reminded") projected.resolve();
  });
  const presence = createPresence();
  presence.set({}, "school");
  const push = startPush(
    log,
    {
      project: "test",
      send: async (_, data) => {
        sent.push(data);
        return data.item_id === "failed" ? "failed" : "sent";
      },
    },
    undefined,
    presence,
  );
  try {
    await projected.promise;
    const reminders = sent.filter((data) => data.key?.startsWith("reminder:"));
    expect(reminders.map((data) => data.item_id).sort()).toEqual(["confirmed", "confirmed", "failed", "failed"]);
    const timestamp = Number(reminders.find((data) => data.item_id === "confirmed")?.updated_at);
    expect(log.state().cards.confirmed?.remindedAt).toBe(timestamp);
    expect(["failed", "watching", "closed"].map((id) => log.state().cards[id]?.remindedAt)).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    expect(log.ofTypes(["card.reminded"], 0)).toHaveLength(1);
    const reopened = openEventLog(path);
    try {
      expect(reopened.state().cards.confirmed?.remindedAt).toBe(timestamp);
    } finally {
      reopened.close();
    }
  } finally {
    push.stop();
    log.close();
  }
});

test("OnlyMessagesNotify: a turn that only posted a card, or only answered another bot, adds no message buzz", async () => {
  const rig = pushRig();
  rig.turn("t1");
  rig.log.append({
    type: "item.added",
    item: {
      kind: "card",
      id: "c1",
      botId: "inbox",
      at: Date.now(),
      answer: null,
      card: { type: "question", prompt: "Which folder?", options: [{ key: "a", label: "Promos" }] },
    },
  });
  rig.ended("t1");
  rig.turn("t2");
  rig.log.append({ type: "handoff.answered", handoffId: "h1", text: "Booked it." });
  rig.ended("t2");
  await Bun.sleep(10);
  expect(rig.messages()).toEqual([]);
  rig.done();
});

test("NoBuzzWhileWatching: no buzz while any app has that bot's chat on screen; leaving the chat turns buzzes back on", async () => {
  const rig = pushRig();
  const web = {};
  const phone = {};
  rig.presence.set(web, "inbox");
  rig.presence.set(phone, "school");
  rig.turn("t1");
  rig.said("m1", "Done.");
  rig.ended("t1");
  await Bun.sleep(10);
  rig.presence.set(web, null);
  rig.turn("t2");
  rig.said("m2", "Done again.");
  rig.ended("t2");
  await Bun.sleep(10);
  expect(rig.messages()).toEqual([message(rig.log, "m2")]);
  rig.done();
});

test("StaleWatchExpires: a laptop that sleeps with the chat open stops hiding finished work once it misses its renewals", async () => {
  let clock = 1_000_000;
  const rig = pushRig(() => clock);
  const laptop = {};
  const phone = {};
  rig.presence.set(laptop, "inbox");
  rig.presence.set(phone, "inbox");
  clock += PRESENCE_TTL_MS - 1_000;
  rig.presence.set(phone, "inbox");
  rig.turn("t1");
  rig.said("m1", "Done.");
  rig.ended("t1");
  await Bun.sleep(10);
  rig.presence.set(phone, null);
  clock += 2_000;
  rig.turn("t2");
  rig.said("m2", "Done again.");
  rig.ended("t2");
  await Bun.sleep(10);
  expect(rig.messages()).toEqual([message(rig.log, "m2")]);
  rig.done();
});

test("NoPushOnStop: a turn he stopped never buzzes, even if the bot got a word out first", async () => {
  const rig = pushRig();
  rig.turn("t1");
  rig.said("m1", "Starting on the promos.");
  rig.log.append({ type: "turn.stopped", botId: "inbox", turnId: "t1" });
  rig.said("m2", "Stopped.");
  rig.ended("t1", "interrupted");
  await Bun.sleep(10);
  expect(rig.messages()).toEqual([]);
  rig.done();
});

test("AwayHearsDone: a turn he stopped and then wrote to again buzzes for what it said, even before the Stop", async () => {
  const rig = pushRig();
  rig.turn("t1");
  rig.said("m1", "Found the flight: $212 on Delta.");
  rig.log.append({ type: "turn.stopped", botId: "inbox", turnId: "t1" });
  rig.turn("t1");
  rig.ended("t1");
  await Bun.sleep(10);
  expect(rig.messages()).toEqual([message(rig.log, "m1")]);
  rig.done();
});

test("NoRepeatAfterRestart: a restart never buzzes again for an old message; the bot it resumes buzzes once for its new one", async () => {
  const home = mkdtempSync(join(tmpdir(), "chitti-push-restart-"));
  const before = openEventLog(join(home, "events.sqlite"));
  before.append({
    type: "bot.created",
    bot: { id: "inbox", color: "orange", blob: 2, job: "", task: "", apps: [], skills: [], createdAt: 0 },
  });
  before.append({
    type: "device.registered",
    device: { id: "android-1234", name: "Pixel", platform: "android", pushToken: "tok", at: 0 },
  });
  before.append({ type: "turn.started", botId: "inbox", turnId: "t1", harness: "claude" });
  before.append({
    type: "item.added",
    item: { kind: "bot", id: "old-1", botId: "inbox", at: 1, text: "Done.", harness: "claude" },
  });
  before.append({ type: "turn.ended", botId: "inbox", turnId: "t1", status: "completed" });
  before.append({ type: "turn.started", botId: "inbox", turnId: "t2", harness: "claude" });
  before.append({
    type: "item.added",
    item: { kind: "bot", id: "old-2", botId: "inbox", at: 2, text: "Halfway.", harness: "claude" },
  });
  before.close();

  const harnesses = { codex: new FakeHarness("codex", 5, 0), claude: new FakeHarness("claude", 5, 0) };
  const chitti = createChitti({ home, toolsBaseUrl: "http://127.0.0.1:1", harnesses });
  const sent: Record<string, string>[] = [];
  const push = startPush(
    chitti.log,
    {
      project: "test",
      send: async (_token, data) => {
        sent.push(data);
        return "sent";
      },
    },
    () => {},
    chitti.presence,
    1,
  );
  const deadline = Date.now() + 5_000;
  while (chitti.log.state().bots.inbox!.turn && Date.now() < deadline) await Bun.sleep(20);
  await Bun.sleep(20);
  const resumed = chitti.log.state().bots.inbox!.items.findLast((i) => i.kind === "bot")!;
  expect(resumed.id).not.toStartWith("old-");
  expect(sent.filter((d) => d.chitti_kind === "message").map((d) => d.item_id)).toEqual([resumed.id]);
  push.stop();
  await chitti.close();
});

test("a bot calling rings his phone with its reason and look; answering or hanging up stops the ring", async () => {
  const log = openEventLog(join(mkdtempSync(join(tmpdir(), "chitti-push-")), "e.sqlite"));
  log.append({
    type: "bot.created",
    bot: { id: "infra", color: "teal", blob: 1, job: "", task: "", apps: [], skills: [], createdAt: 0 },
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
      ledger_id: log.noticeLedgerId,
      key: "call:c2",
      seq: "4",
      op: "show",
      loud: "true",
      updated_at: expect.any(String),
      call_id: "c2",
      bot_id: "infra",
      bot_color: "teal",
      bot_blob: "1",
      title: "infra",
      body: "Your site's down. I can roll back.",
      path: "/b/infra",
    },
    {
      ledger_id: log.noticeLedgerId,
      key: "call:c2",
      seq: "5",
      op: "close",
      loud: "false",
      chitti_kind: "call-answered",
      updated_at: expect.any(String),
      call_id: "c2",
      bot_id: "infra",
    },
    {
      ledger_id: log.noticeLedgerId,
      key: "call:c2",
      seq: "6",
      op: "close",
      loud: "false",
      chitti_kind: "call-ended",
      updated_at: expect.any(String),
      call_id: "c2",
      bot_id: "infra",
      status: "ended",
    },
  ]);
  push.stop();
  log.close();
});

test("a bot call he doesn't pick up leaves a missed call on his phone; one he declines just stops ringing", async () => {
  const log = openEventLog(join(mkdtempSync(join(tmpdir(), "chitti-push-")), "e.sqlite"));
  log.append({
    type: "bot.created",
    bot: { id: "infra", name: "Ops", color: "teal", blob: 1, job: "", task: "", apps: [], skills: [], createdAt: 0 },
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
      ledger_id: log.noticeLedgerId,
      key: "call:c1",
      seq: "4",
      op: "close",
      loud: "false",
      updated_at: expect.any(String),
      call_id: "c1",
      bot_id: "infra",
      status: "missed",
      title: "Missed call from Ops",
      body: "Your site's down.",
      path: "/b/infra",
    },
    {
      ledger_id: log.noticeLedgerId,
      key: "call:c2",
      seq: "6",
      op: "close",
      loud: "false",
      chitti_kind: "call-ended",
      updated_at: expect.any(String),
      call_id: "c2",
      bot_id: "infra",
      status: "declined",
    },
  ]);
  push.stop();
  log.close();
});

test("a card closing for any reason takes its alert off his phone; a browser tile never alerted, so it sends nothing", async () => {
  const log = openEventLog(join(mkdtempSync(join(tmpdir(), "chitti-push-")), "e.sqlite"));
  log.append({
    type: "bot.created",
    bot: { id: "school", color: "blue", blob: 0, job: "", task: "", apps: [], skills: [], createdAt: 0 },
  });
  log.append({
    type: "device.registered",
    device: { id: "android-1234", name: "Pixel", platform: "android", pushToken: "tok", at: 0 },
  });
  const sent: Record<string, string>[] = [];
  const push = startPush(
    log,
    {
      project: "test",
      send: async (_token, data) => {
        sent.push(data);
        return "sent";
      },
    },
    undefined,
    undefined,
    1,
  );
  const card = (id: string, card: Card) =>
    log.append({ type: "item.added", item: { kind: "card", id, botId: "school", at: 1, card, answer: null } });
  card("b1", { type: "blocked", reason: "Type your Cengage password.", screen: "tab", target: null });
  card("w1", { type: "watch", screen: "tab", target: null, note: "Browsing in its own Chrome" });
  await Bun.sleep(10);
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

test("the live card sends the latest step once per debounce window and skips unchanged cards", () => {
  jest.useFakeTimers();
  const log = openEventLog(join(mkdtempSync(join(tmpdir(), "chitti-push-")), "e.sqlite"));
  log.append({
    type: "bot.created",
    bot: { id: "school", color: "blue", blob: 0, job: "", task: "", apps: [], skills: [], createdAt: 0 },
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
  onTestFinished(() => {
    push.stop();
    log.close();
    jest.useRealTimers();
  });
  const activity = () =>
    sent.filter((d) => d.chitti_kind === "activity").map((d) => [d.title, d.text, d.chip, d.face_0]);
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
  jest.advanceTimersByTime(2499);
  expect(activity()).toEqual([]);
  jest.advanceTimersByTime(1);
  const delivered = [["school is working", "Finding Problem Set 4 on Moodle…", "school", "blue\t0\twork"]];
  expect(activity()).toEqual(delivered);
  log.append({ type: "bot.updated", botId: "school", patch: { task: "" } });
  jest.advanceTimersByTime(2500);
  expect(activity()).toEqual(delivered);
});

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

test("a bot told not to report back stays quiet when it finishes, but still buzzes for a card", async () => {
  const rig = pushRig();
  rig.log.append({ type: "bot.updated", botId: "inbox", patch: { tellsWhenDone: false } });
  rig.turn("t1");
  rig.said("m1", "Cleared 40 promos.");
  rig.ended("t1");
  rig.log.append({
    type: "item.added",
    item: { kind: "card", id: "c1", botId: "inbox", at: 1, card: question, answer: null },
  });
  await Bun.sleep(20);
  expect(rig.messages()).toEqual([]);
  expect(rig.overSocket).toEqual([]);
  expect(rig.alerts()).toEqual(["c1"]);
  rig.done();
});

test("with notifications off nothing buzzes, not even a card held from just before; back on, new ones do", async () => {
  const rig = pushRig();
  const ask = (id: string) =>
    rig.log.append({
      type: "item.added",
      item: { kind: "card", id, botId: "inbox", at: 1, card: question, answer: null },
    });
  ask("held");
  rig.log.append({ type: "notifications.set", on: false });
  ask("muted");
  rig.turn("t1");
  rig.said("m1", "Done.");
  rig.ended("t1");
  await Bun.sleep(20);
  expect(rig.messages()).toEqual([]);
  expect(rig.alerts()).toEqual([]);
  expect(latestNotices(rig.log.state(), "ledger").latest.map((notice) => notice.key)).toEqual(["live"]);
  rig.log.append({ type: "notifications.set", on: true });
  ask("after");
  await Bun.sleep(20);
  expect(rig.alerts()).toEqual(["after"]);
  rig.done();
});
