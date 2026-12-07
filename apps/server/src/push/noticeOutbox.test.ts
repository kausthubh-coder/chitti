import { expect, jest, onTestFinished, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Card } from "@chitti/core/protocol";
import { closeCard, postCard } from "../cards/ledger.ts";
import { openEventLog } from "../events/eventLog.ts";
import { createPresence } from "./presence.ts";
import { ACTIVITY_DEBOUNCE_MS, startPush } from "./push.ts";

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
  const app = phone();
  app.presence.set({}, "inbox");
  app.post();
  expect(app.sent.filter((data) => data.chitti_kind === "alert")).toEqual([]);
});

test("ClosedAlertNeverShows: the card close carries a higher seq on the same key as the show", async () => {
  const app = phone();
  const posted = app.post();
  const closed = app.close();
  await Bun.sleep(10);
  expect(app.sent.map(({ key, seq, op }) => ({ key, seq, op }))).toEqual([
    { key: "card:question", seq: String(posted), op: "show" },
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
