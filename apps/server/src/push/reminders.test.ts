import { expect, jest, onTestFinished, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Card, CardClose } from "@chitti/core/protocol";
import { createCards } from "../cards/cards.ts";
import { closeCard, postCard, restartCards } from "../cards/ledger.ts";
import { openEventLog } from "../events/eventLog.ts";
import type { FcmSender } from "./fcm.ts";
import { createPresence } from "./presence.ts";
import { NOTICE_GRACE_MS, startPush } from "./push.ts";

const HOUR = 60 * 60_000;
const question: Card = {
  type: "question",
  prompt: "Which folder?",
  options: [
    { key: "A", label: "Promos" },
    { key: "B", label: "Archive" },
  ],
};
const review: Card = {
  type: "approval",
  action: "other",
  title: "Set up a webhook?",
  rows: [],
  confirm: "Set up",
  decline: "Not now",
  reviewInChat: true,
  answerOnCard: true,
};
const blocked: Card = { type: "blocked", reason: "The Mac needs your input.", screen: "desktop", target: null };

function rig(deliver: FcmSender["send"] = async () => "sent") {
  jest.useFakeTimers({ now: new Date("2026-12-07T12:00:00Z") });
  const home = mkdtempSync(join(tmpdir(), "chitti-card-reminders-"));
  const path = join(home, "events.sqlite");
  let log = openEventLog(path);
  log.append({
    type: "bot.created",
    bot: {
      id: "inbox",
      name: "Postie",
      color: "orange",
      blob: 2,
      about: "",
      task: "",
      apps: [],
      skills: [],
      createdAt: 0,
    },
  });
  const register = (id: string, pushToken = id) =>
    log.append({
      type: "device.registered",
      device: { id, name: id, platform: "android", pushToken, at: Date.now() },
    });
  register("pixel");
  const alerts: { token: string; data: Record<string, string> }[] = [];
  const sender: FcmSender = {
    project: "test",
    send: (token, data, collapse) => {
      if (data.chitti_kind === "alert") alerts.push({ token, data });
      return deliver(token, data, collapse);
    },
  };
  const presence = createPresence();
  let push = startPush(log, sender, undefined, presence);
  const stop = () => {
    push.stop();
    log.close();
  };
  onTestFinished(() => {
    stop();
    jest.useRealTimers();
    rmSync(home, { recursive: true, force: true });
  });
  return {
    get log() {
      return log;
    },
    alerts,
    presence,
    register,
    post(id: string, card: Card, at = Date.now()) {
      postCard(log, "inbox", id, card, { kind: "message" }, at);
    },
    restart(downtime: number) {
      stop();
      jest.advanceTimersByTime(downtime);
      log = openEventLog(path);
      restartCards(log);
      push = startPush(log, sender, undefined, presence);
    },
  };
}

async function letPushFinish() {
  await Promise.resolve();
  jest.advanceTimersByTime(NOTICE_GRACE_MS);
  await Promise.resolve();
  await Promise.resolve();
}

test.each([question, review, blocked])(
  "an open $type card alerts once more at one hour with its original actions",
  async (card) => {
    const phone = rig();
    phone.post("card", card, Date.now() - 10_000);
    await letPushFinish();
    const alertedAt = Date.now();
    expect(phone.alerts).toHaveLength(1);
    const [first] = phone.alerts;
    if (card.type === "approval")
      expect(JSON.parse(first!.data.actions!)).toEqual([{ type: "open", label: "Review in chat", path: "/b/inbox" }]);
    jest.advanceTimersByTime(HOUR - 1);
    expect(phone.alerts).toEqual([first!]);
    jest.advanceTimersByTime(1);
    expect(phone.alerts).toEqual([
      first!,
      {
        token: "pixel",
        data: {
          ...first!.data,
          key: "reminder:card",
          seq: String(phone.log.state().cards.card!.postedSeq),
          updated_at: String(alertedAt + HOUR),
        },
      },
    ]);
    jest.advanceTimersByTime(3 * HOUR);
    expect(phone.alerts).toHaveLength(2);
  },
);

const closes: Omit<CardClose, "commandId">[] = [
  { status: "answered", why: "answer", by: "you", via: "notification", answer: { type: "option", key: "A" } },
  { status: "withdrawn", why: "stopped", by: "chitti", via: "chitti" },
];

test.each(closes)("a $status card stays quiet while another open card reminds", async (close) => {
  const phone = rig();
  phone.post("question", question);
  phone.post("review", review);
  await letPushFinish();
  jest.advanceTimersByTime(HOUR - 1);
  expect(closeCard(phone.log, "question", close).closed).toBe(true);
  jest.advanceTimersByTime(1);
  expect(phone.alerts.map(({ data }) => data.item_id)).toEqual(["question", "review", "review"]);
});

test("a blocked card whose wait expires before the hour stays quiet", async () => {
  const phone = rig();
  const cards = createCards(phone.log, () => "blocked");
  const waiting = cards.ask("inbox", blocked, new AbortController().signal);
  phone.post("review", review);
  await letPushFinish();
  jest.advanceTimersByTime(HOUR);
  expect(await waiting).toBeNull();
  expect(phone.log.state().cards.blocked?.status).toBe("expired");
  expect(phone.alerts.map(({ data }) => data.item_id)).toEqual(["blocked", "review", "review"]);
});

test("a restart picks up the overdue reminder once", async () => {
  const phone = rig();
  phone.post("question", question);
  await letPushFinish();
  jest.advanceTimersByTime(HOUR / 2);
  expect(phone.alerts).toHaveLength(1);
  phone.restart(HOUR);
  jest.advanceTimersByTime(1);
  expect(phone.alerts.map(({ data }) => data.item_id)).toEqual(["question", "question"]);
  phone.restart(0);
  jest.advanceTimersByTime(HOUR);
  expect(phone.alerts).toHaveLength(2);
});

test("a suppressed card leaves a recorded decision and an hourly reminder after restart", async () => {
  const phone = rig();
  phone.presence.set({}, "inbox");
  phone.post("question", question);
  await letPushFinish();
  expect(phone.alerts).toEqual([]);
  const postedSeq = phone.log.state().cards.question!.postedSeq;
  expect(phone.log.since(postedSeq)).toContainEqual(
    expect.objectContaining({
      type: "notice.resolved",
      key: "card:question",
      noticeSeq: postedSeq,
      outcome: "suppressed",
    }),
  );
  phone.restart(HOUR);
  jest.advanceTimersByTime(1);
  expect(phone.alerts.map(({ data }) => data.key)).toEqual(["reminder:question"]);
});

test("a server restart keeps the held card and sends it once when the chat is away", async () => {
  const phone = rig();
  phone.post("question", question);
  jest.advanceTimersByTime(NOTICE_GRACE_MS / 2);
  expect(phone.alerts).toEqual([]);
  phone.restart(0);
  await letPushFinish();
  expect(phone.alerts.map(({ data }) => data.key)).toEqual(["card:question"]);
  phone.restart(0);
  await letPushFinish();
  expect(phone.alerts.map(({ data }) => data.key)).toEqual(["card:question"]);
});

test("the reminder goes to the devices FCM accepted the first alert for, including a rotated token", async () => {
  const phone = rig(async (token) => (token === "offline" ? "failed" : "sent"));
  phone.register("tablet");
  phone.register("old");
  phone.register("offline");
  phone.post("question", question);
  await letPushFinish();
  expect(phone.alerts.map(({ token }) => token)).toEqual(["pixel", "tablet", "old", "offline"]);

  phone.register("tablet", "tablet-new-token");
  phone.log.append({ type: "device.removed", deviceId: "old", reason: "removed" });
  phone.register("new");
  phone.restart(0);
  jest.advanceTimersByTime(HOUR);
  expect(
    phone.alerts
      .slice(4)
      .map(({ token }) => token)
      .sort(),
  ).toEqual(["pixel", "tablet-new-token"]);
});

test("NoBuzzWhileWatching: the hour reminder stays quiet when he is on that chat", async () => {
  const phone = rig();
  phone.post("question", question);
  await letPushFinish();
  jest.advanceTimersByTime(HOUR - 1);
  phone.presence.set({}, "inbox");
  jest.advanceTimersByTime(1);
  expect(phone.alerts.map(({ data }) => data.key)).toEqual(["card:question"]);
});
