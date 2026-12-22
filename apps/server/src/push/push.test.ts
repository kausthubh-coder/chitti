import { Database } from "bun:sqlite";
import { expect, jest, onTestFinished, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LIVE_AFTER_MS, noticesOf, REMIND_AFTER_MS } from "@chitti/core/notices.logic";
import type { Card } from "@chitti/core/protocol";
import { createChitti } from "../app.ts";
import { type EventLog, openEventLog } from "../events/eventLog.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import type { Delivery } from "./fcm.ts";
import { createNotices } from "./notices.ts";
import { startPush } from "./push.ts";

function feed(log: EventLog, graceMs = 1) {
  const notices = createNotices(log, graceMs);
  onTestFinished(notices.stop);
  return notices;
}

const ask: Card = {
  type: "question",
  prompt: "Which folder?",
  options: [
    { key: "a", label: "Promos" },
    { key: "b", label: "Work" },
  ],
};

function pushRig({ path = join(mkdtempSync(join(tmpdir(), "chitti-push-")), "e.sqlite"), graceMs = 1 } = {}) {
  const log = openEventLog(path);
  const notices = createNotices(log, graceMs);
  if (!log.state().bots.inbox) {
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
  }
  const sent: { data: Record<string, string>; delivery: Delivery }[] = [];
  const results: ("sent" | "failed")[] = [];
  const push = startPush(
    log,
    notices,
    {
      project: "test",
      send: async (_token, data, delivery) => {
        sent.push({ data, delivery });
        return results.shift() ?? "sent";
      },
    },
    () => {},
    5,
  );
  const stop = () => {
    push.stop();
    notices.stop();
    log.close();
  };
  onTestFinished(() => {
    try {
      stop();
    } catch {}
  });
  const alerts = () => sent.filter(({ data }) => data.bot_id).map(({ data }) => `${data.bot_id} ${data.short}`);
  const said = (id: string, text: string) =>
    log.append({
      type: "item.added",
      item: { kind: "bot", id, botId: "inbox", at: Date.now(), text, harness: "claude" },
    });
  const card = (id: string, c: Card = ask, at = Date.now()) =>
    log.append({ type: "item.added", item: { kind: "card", id, botId: "inbox", at, answer: null, card: c } });
  const turn = (turnId: string) => log.append({ type: "turn.started", botId: "inbox", turnId, harness: "claude" });
  const ended = (turnId: string, status: "completed" | "interrupted" = "completed") =>
    log.append({ type: "turn.ended", botId: "inbox", turnId, status });
  const read = () => log.append({ type: "chat.read", botId: "inbox", readAt: Date.now() });
  return { path, log, notices, sent, results, alerts, said, card, turn, ended, read, stop };
}

const settled = () => Bun.sleep(80);

test("AwayHearsDone: a bot finishing while he's away buzzes his phone once, when the turn ends, saying only who", async () => {
  const rig = pushRig();
  await settled();
  rig.sent.length = 0;
  rig.turn("t1");
  rig.said("m1", "On it.");
  rig.said("m2", "Cleared 40 promos from Amazon and Target.");
  await settled();
  expect(rig.sent).toEqual([]);
  rig.ended("t1");
  await settled();
  expect(rig.sent).toEqual([
    {
      data: {
        chitti_kind: "notices",
        ledger_id: rig.log.noticeLedgerId,
        bot_id: "inbox",
        bot_name: "Postie",
        short: "sent you a message",
        loud_at: expect.stringMatching(/^\d+$/),
        path: "/b/inbox",
        face: expect.stringContaining('"shape"'),
      },
      delivery: { priority: "HIGH", ttl: "86400s" },
    },
  ]);
});

test("a message he already read, or reads during the grace, never reaches the phone; one he reads later clears quietly", async () => {
  const rig = pushRig({ graceMs: 100 });
  rig.turn("t1");
  rig.said("m1", "Done.");
  rig.read();
  rig.ended("t1");
  rig.turn("t2");
  await Bun.sleep(5);
  rig.said("m2", "Done again.");
  rig.ended("t2");
  await Bun.sleep(60);
  rig.read();
  await Bun.sleep(150);
  expect(rig.alerts()).toEqual([]);
  rig.card("c1");
  await Bun.sleep(250);
  expect(rig.alerts()).toEqual(["inbox needs you"]);
  rig.sent.length = 0;
  rig.read();
  await settled();
  expect(rig.sent).toEqual([
    {
      data: { chitti_kind: "notices", ledger_id: rig.log.noticeLedgerId },
      delivery: { priority: "NORMAL", ttl: "86400s", collapse_key: "chitti-notices" },
    },
  ]);
});

test("OneBuzzPerTurn: a turn that leaves a card waiting buzzes for the card, and closing the card for any reason clears it", async () => {
  const rig = pushRig();
  rig.turn("t1");
  rig.said("m1", "Two folders match.");
  rig.card("c1");
  rig.ended("t1");
  await settled();
  expect(rig.alerts()).toEqual(["inbox needs you"]);
  rig.read();
  rig.log.append({ type: "card.answered", botId: "inbox", itemId: "c1", answer: { type: "dismissed" } });
  await settled();
  expect(rig.notices.current().bots).toEqual([]);
  expect(rig.sent.at(-1)?.delivery.priority).toBe("NORMAL");
});

test("ClosedAlertNeverShows: a card that closes inside the grace is never sent, and a browser tile never was", async () => {
  const rig = pushRig({ graceMs: 100 });
  rig.card("c1");
  rig.card("w1", { type: "watch", screen: "tab", target: null, note: "Browsing in its own Chrome" });
  rig.log.append({ type: "card.answered", botId: "inbox", itemId: "c1", answer: { type: "dismissed" } });
  await Bun.sleep(250);
  expect(rig.alerts()).toEqual([]);
});

test("NoPushOnStop: a turn he stopped never buzzes, even if the bot got a word out first", async () => {
  const rig = pushRig();
  rig.turn("t1");
  rig.said("m1", "Starting on the promos.");
  rig.log.append({ type: "turn.stopped", botId: "inbox", turnId: "t1" });
  rig.said("m2", "Stopped.");
  rig.ended("t1", "interrupted");
  await settled();
  expect(rig.alerts()).toEqual([]);
});

test("a restart sends what is still unread again, so nothing is lost while the server was down", async () => {
  const rig = pushRig();
  rig.read();
  await Bun.sleep(5);
  rig.card("c1");
  rig.stop();
  const again = pushRig({ path: rig.path });
  await settled();
  expect(again.alerts()).toEqual(["inbox needs you"]);
  expect(again.notices.current().bots.map(({ lines }) => lines.map(({ text }) => text))).toEqual([["Which folder?"]]);
});

test("the first start with shared reading marks old chats read, so an update never replays them", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "chitti-push-")), "e.sqlite");
  const log = openEventLog(path);
  log.append({
    type: "bot.created",
    bot: { id: "inbox", color: "orange", blob: 2, job: "", task: "", apps: [], skills: [], createdAt: 0 },
  });
  log.append({ type: "turn.started", botId: "inbox", turnId: "t1", harness: "claude" });
  log.append({
    type: "item.added",
    item: { kind: "bot", id: "old", botId: "inbox", at: Date.now(), text: "Done.", harness: "claude" },
  });
  log.append({ type: "turn.ended", botId: "inbox", turnId: "t1", status: "completed" });
  log.close();
  const old = new Database(path);
  old.run("CREATE TABLE alert_delivery (id INTEGER PRIMARY KEY)");
  old.close();
  for (const reads of [1, 1]) {
    const reopened = openEventLog(path);
    expect(reopened.ofTypes(["chat.read"], 0)).toHaveLength(reads);
    expect(noticesOf(reopened.state(), "ledger", Date.now(), 0).bots).toEqual([]);
    reopened.close();
  }
});

test("NoRepeatAfterRestart: the bot a restart resumes buzzes once, for its new message", async () => {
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
    item: { kind: "bot", id: "old", botId: "inbox", at: 2, text: "Halfway.", harness: "claude" },
  });
  before.close();
  const harnesses = { codex: new FakeHarness("codex", 5, 0), claude: new FakeHarness("claude", 5, 0) };
  const chitti = createChitti({ home, toolsBaseUrl: "http://127.0.0.1:1", harnesses, noticeGraceMs: 1 });
  const sent: Record<string, string>[] = [];
  const push = startPush(chitti.log, chitti.notices, {
    project: "test",
    send: async (_token, data) => {
      sent.push(data);
      return "sent";
    },
  });
  onTestFinished(async () => {
    push.stop();
    await chitti.close();
  });
  const deadline = Date.now() + 5_000;
  while (chitti.log.state().bots.inbox!.turn && Date.now() < deadline) await Bun.sleep(20);
  await settled();
  expect(sent.filter((data) => data.bot_id)).toHaveLength(1);
  const [notice] = chitti.notices.current().bots;
  const latest = chitti.log.state().bots.inbox!.items.findLast(({ kind }) => kind === "bot");
  expect(latest?.id).not.toBe("old");
  expect(notice?.lines.at(-1)?.at).toBe(latest!.at);
});

test("a card waiting an hour asks once more across restarts, and an answered one never does", async () => {
  const rig = pushRig();
  const hourAgo = Date.now() - REMIND_AFTER_MS;
  rig.card("open", ask, hourAgo);
  rig.card("answered", ask, hourAgo);
  rig.log.append({ type: "card.answered", botId: "inbox", itemId: "answered", answer: { type: "option", key: "a" } });
  await settled();
  const { cards } = rig.log.state();
  expect(cards.open?.remindedAt).toBeGreaterThanOrEqual(hourAgo + REMIND_AFTER_MS);
  expect(cards.answered?.remindedAt).toBeUndefined();
  expect(rig.notices.current().bots[0]?.lines.at(-1)?.text).toBe("I still need your answer. It's been an hour.");
  rig.stop();
  const again = pushRig({ path: rig.path });
  await settled();
  expect(again.log.ofTypes(["card.reminded"], 0)).toHaveLength(1);
});

test("a push Google refuses is tried again, unless he read the chat meanwhile", async () => {
  const rig = pushRig();
  await settled();
  rig.sent.length = 0;
  rig.results.push("failed", "failed");
  rig.card("c1");
  await Bun.sleep(150);
  expect(rig.alerts()).toEqual(["inbox needs you", "inbox needs you", "inbox needs you"]);
  rig.sent.length = 0;
  await Bun.sleep(50);
  expect(rig.sent).toEqual([]);
});

test("PhonesAreIndependent: a phone Google can't reach is retried alone", async () => {
  const log = openEventLog(join(mkdtempSync(join(tmpdir(), "chitti-push-")), "e.sqlite"));
  const notices = feed(log);
  log.append({
    type: "bot.created",
    bot: { id: "inbox", color: "orange", blob: 2, job: "", task: "", apps: [], skills: [], createdAt: 0 },
  });
  for (const id of ["bad", "good"])
    log.append({ type: "device.registered", device: { id, name: id, platform: "android", pushToken: id, at: 0 } });
  const tries: string[] = [];
  const send = async (token: string, data: Record<string, string>) => {
    if (!data.bot_id) return "sent" as const;
    tries.push(token);
    return token === "bad" && tries.length < 5 ? ("failed" as const) : ("sent" as const);
  };
  const push = startPush(log, notices, { project: "test", send }, () => {}, 5);
  onTestFinished(push.stop);
  log.append({
    type: "item.added",
    item: { kind: "card", id: "c1", botId: "inbox", at: Date.now(), answer: null, card: ask },
  });
  await Bun.sleep(250);
  expect(tries.filter((token) => token === "good")).toHaveLength(1);
  expect(tries.filter((token) => token === "bad")).toHaveLength(4);
});

test("live work reaches the phone after a minute, new words every ten seconds over the socket and every three minutes by push, and it goes at once when the job ends", () => {
  jest.useFakeTimers();
  onTestFinished(() => {
    jest.useRealTimers();
  });
  const rig = pushRig();
  const live = () => rig.notices.current().live?.text;
  const socket: (string | undefined)[] = [];
  rig.notices.onChange((notices) => socket.push(notices.live?.text));
  jest.advanceTimersByTime(100);
  const from = Date.now();
  rig.sent.length = 0;
  socket.length = 0;
  rig.turn("t1");
  jest.advanceTimersByTime(LIVE_AFTER_MS - 100);
  expect([rig.sent.length, live()]).toEqual([0, undefined]);
  jest.advanceTimersByTime(200);
  expect([rig.sent.length, live()]).toEqual([1, "Thinking it over"]);
  const step = (id: string, kind: "browse" | "search") =>
    rig.log.append({
      type: "item.added",
      item: { kind: "steps", id, botId: "inbox", at: Date.now(), open: true, steps: [{ kind, title: "" }] },
    });
  step("s1", "browse");
  jest.advanceTimersByTime(1_000);
  step("s2", "search");
  jest.advanceTimersByTime(1_000);
  expect(socket).toEqual(["Thinking it over"]);
  jest.advanceTimersByTime(10_000);
  expect(socket).toEqual(["Thinking it over", "Looking things up"]);
  expect(rig.sent).toHaveLength(1);
  jest.advanceTimersByTime(180_000);
  step("s3", "browse");
  jest.advanceTimersByTime(1_000);
  expect(socket).toHaveLength(3);
  expect(rig.sent).toHaveLength(2);
  rig.ended("t1", "interrupted");
  jest.advanceTimersByTime(100);
  expect([rig.sent.length, live()]).toEqual([3, undefined]);
  expect(rig.sent.every(({ delivery }) => delivery.priority === "NORMAL")).toBe(true);
  expect(Date.now()).toBeGreaterThan(from);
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
  const push = startPush(log, feed(log), {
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
      seq: "4",
      updated_at: expect.any(String),
      call_id: "c2",
      bot_id: "infra",
      face: expect.stringContaining('"color":"#289f9f"'),
      title: "infra",
      body: "Your site's down. I can roll back.",
      path: "/b/infra",
    },
    {
      ledger_id: log.noticeLedgerId,
      seq: "5",
      chitti_kind: "call-answered",
      updated_at: expect.any(String),
      call_id: "c2",
      bot_id: "infra",
    },
    {
      ledger_id: log.noticeLedgerId,
      seq: "6",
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
  const push = startPush(log, feed(log), {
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
      seq: "4",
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
      seq: "6",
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
  const push = startPush(log, feed(log), fcm);
  await push.wakePhone();
  expect(tried).toEqual(["live-tok", "dead-tok"]);
  expect(Object.keys(log.state().devices)).toEqual(["android-real-phone"]);
  push.stop();
  log.close();

  const reopened = openEventLog(path);
  const again = startPush(reopened, feed(reopened), fcm);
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
  const push = startPush(log, feed(log), {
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

test("with notifications off a card, a finished job and a reminder reach the phone silently, a bot's call still rings, and only news after switching back on sounds", async () => {
  const rig = pushRig();
  await settled();
  rig.log.append({ type: "notifications.set", on: false });
  rig.card("c1", ask, Date.now() - REMIND_AFTER_MS - 1);
  rig.turn("t1");
  rig.said("m1", "Cleared 40 promos.");
  rig.ended("t1");
  await settled();
  expect(rig.log.state().cards.c1?.remindedAt).toBeNumber();
  expect(rig.notices.current().bots).toMatchObject([{ botId: "inbox", loudAt: 0 }]);
  expect(rig.alerts()).toEqual([]);
  expect(rig.sent.at(-1)).toMatchObject({ data: { chitti_kind: "notices" }, delivery: { priority: "NORMAL" } });
  rig.log.append({ type: "call.started", botId: "inbox", callId: "call-1", from: "bot", reason: "The site is down" });
  await settled();
  expect(rig.sent.at(-1)).toMatchObject({ data: { chitti_kind: "call" }, delivery: { priority: "HIGH" } });
  rig.log.append({ type: "notifications.set", on: true });
  await settled();
  expect(rig.sent.some(({ data }) => data.chitti_kind === "notices" && data.bot_id)).toBe(false);
  rig.card("c2");
  await settled();
  expect(rig.alerts().at(-1)).toBe("inbox needs you");
});

test("Tell me when it finishes: that bot's quiet routine buzzes the phone, and without it stays silent", async () => {
  const rig = pushRig();
  const routine = async (id: string) => {
    rig.log.append({
      type: "turn.started",
      botId: "inbox",
      turnId: id,
      harness: "claude",
      origin: { type: "routine", routineId: "papers" },
    });
    rig.said(`m-${id}`, "Your morning papers are ready.");
    rig.ended(id);
    await settled();
  };
  await routine("t1");
  expect(rig.alerts()).toEqual([]);
  rig.log.append({ type: "bot.updated", botId: "inbox", patch: { tellsWhenDone: true } });
  await routine("t2");
  expect(rig.alerts()).toEqual(["inbox sent you a message"]);
});
