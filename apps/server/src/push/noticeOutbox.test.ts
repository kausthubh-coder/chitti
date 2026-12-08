import { expect, jest, onTestFinished, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Card } from "@chitti/core/protocol";
import { closeCard, postCard } from "../cards/ledger.ts";
import { openEventLog } from "../events/eventLog.ts";
import { createPresence } from "./presence.ts";
import { ACTIVITY_DEBOUNCE_MS, NOTICE_GRACE_MS, startPush } from "./push.ts";

const question: Card = {
  type: "question",
  prompt: "Which folder?",
  options: [{ key: "A", label: "Promos" }],
};

function phone() {
  const home = mkdtempSync(join(tmpdir(), "chitti-outbox-"));
  const log = openEventLog(join(home, "events.sqlite"));
  log.append({
    type: "bot.created",
    bot: { id: "inbox", color: "blue", blob: 0, about: "", task: "", apps: [], skills: [], createdAt: 0 },
  });
  log.append({
    type: "device.registered",
    device: { id: "pixel", name: "Pixel", platform: "android", pushToken: "tok", at: 0 },
  });
  const presence = createPresence();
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
    presence,
  );
  onTestFinished(() => {
    push.stop();
    log.close();
    rmSync(home, { recursive: true, force: true });
  });
  return {
    sent,
    presence,
    post: (id = "question") => {
      postCard(log, "inbox", id, question, { kind: "message" });
      return log.state().seq;
    },
    close: (id = "question") => {
      closeCard(log, id, { status: "withdrawn", why: "stopped", by: "chitti", via: "chitti" });
      return log.state().cards[id]?.closedSeq;
    },
  };
}

test("NoBuzzWhileWatching: the phone gets no card alert when the web is already on the chat", () => {
  jest.useFakeTimers();
  onTestFinished(() => jest.useRealTimers());
  const app = phone();
  app.presence.set({}, "inbox");
  app.post();
  jest.advanceTimersByTime(NOTICE_GRACE_MS);
  expect(app.sent.filter((data) => data.chitti_kind === "alert")).toEqual([]);
});

test("ClosedAlertNeverShows: closing a held card sends only the close", async () => {
  jest.useFakeTimers();
  onTestFinished(() => jest.useRealTimers());
  const app = phone();
  app.post();
  const closed = app.close();
  jest.advanceTimersByTime(NOTICE_GRACE_MS);
  for (let i = 0; i < 10; i++) await Promise.resolve();
  expect(app.sent.filter(({ key }) => key === "card:question").map(({ key, seq, op }) => ({ key, seq, op }))).toEqual([
    { key: "card:question", seq: String(closed), op: "close" },
  ]);
});

test("LiveShowsNow: the calm live notice carries the close seq and supersedes the waiting view", () => {
  jest.useFakeTimers();
  onTestFinished(() => jest.useRealTimers());
  const app = phone();
  const posted = app.post();
  jest.advanceTimersByTime(ACTIVITY_DEBOUNCE_MS);
  const closed = app.close();
  jest.advanceTimersByTime(ACTIVITY_DEBOUNCE_MS);
  expect(
    app.sent
      .filter((data) => data.chitti_kind === "activity")
      .map(({ key, seq, active, title }) => ({
        key,
        seq,
        active,
        title,
      })),
  ).toEqual([
    { key: "live", seq: String(posted), active: "true", title: "inbox needs you" },
    { key: "live", seq: String(closed), active: "false", title: "All caught up" },
  ]);
});

test("LiveShowsNow: opening and closing a card inside one debounce sends calm to phones that synced mid-window", () => {
  jest.useFakeTimers();
  onTestFinished(() => jest.useRealTimers());
  const app = phone();
  app.post();
  app.close();
  jest.advanceTimersByTime(ACTIVITY_DEBOUNCE_MS);
  app.post("second");
  const closed = app.close("second");
  jest.advanceTimersByTime(ACTIVITY_DEBOUNCE_MS);
  const live = app.sent.filter((data) => data.chitti_kind === "activity");
  expect(live.map(({ title }) => title)).toEqual(["All caught up", "All caught up"]);
  expect(live.at(-1)?.seq).toBe(String(closed));
});

test("a failed turn buzzes once across replays, Stop stays quiet, and a watched failure is silent", async () => {
  const home = mkdtempSync(join(tmpdir(), "chitti-failed-run-"));
  const path = join(home, "events.sqlite");
  const sent: Record<string, string>[] = [];
  const sender = {
    project: "test",
    async send(_: string, data: Record<string, string>) {
      if (data.chitti_kind === "routine-failed") sent.push(data);
      return "sent" as const;
    },
  };
  let log = openEventLog(path);
  const presence = createPresence();
  let push = startPush(log, sender, undefined, presence);
  onTestFinished(() => {
    push.stop();
    log.close();
    rmSync(home, { recursive: true, force: true });
  });
  log.append(
    {
      type: "bot.created",
      bot: { id: "inbox", color: "blue", blob: 0, about: "", task: "", apps: [], skills: [], createdAt: 0 },
    },
    {
      type: "device.registered",
      device: { id: "pixel", name: "Pixel", platform: "android", pushToken: "tok", at: 0 },
    },
  );
  log.append({
    type: "turn.ended",
    botId: "inbox",
    turnId: "first",
    status: "failed",
    failure: { itemId: "error-first", quiet: false },
  });
  log.append({ type: "turn.ended", botId: "inbox", turnId: "stopped", status: "interrupted" });
  const web = {};
  presence.set(web, "inbox");
  log.append({
    type: "routine.run.ended",
    botId: "inbox",
    id: "watched",
    status: "failed",
    reason: "Private error data",
    failure: { itemId: "error-watched", quiet: true },
  });
  presence.set(web, null);
  await Bun.sleep(10);
  for (let replay = 0; replay < 2; replay++) {
    push.stop();
    log.close();
    log = openEventLog(path);
    push = startPush(log, sender);
    await Bun.sleep(10);
  }
  expect(sent.map(({ key, loud, title, body, path }) => ({ key, loud, title, body, path }))).toEqual([
    {
      key: "routine:turn:first",
      loud: "true",
      title: "inbox's run failed",
      body: "Tap to see what happened.",
      path: "/b/inbox?item=error-first",
    },
    {
      key: "routine:watched",
      loud: "false",
      title: "inbox's routine failed",
      body: "Tap to see what happened.",
      path: "/b/inbox?item=error-watched",
    },
  ]);
});
