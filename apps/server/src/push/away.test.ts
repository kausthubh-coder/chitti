import { afterEach, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@chitti/core/client";
import { PRIVATE_MESSAGE } from "@chitti/core/notify.logic";
import type { AppState, Notice, NoticesMessage } from "@chitti/core/protocol";
import { noticeData } from "@chitti/core/protocol";
import { createChitti } from "../app.ts";
import { closeCard, postCard } from "../cards/ledger.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import type { HarnessEvent, TurnRequest, TurnResult } from "../harness/harness.ts";
import { startHttp } from "../http/server.ts";
import { trustLocal } from "../http/whoIs.ts";
import { reserveTestPort } from "../testFixtures.ts";
import { startPush } from "./push.ts";

const running: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const stop of running.splice(0)) await stop();
});

function boot(
  harnesses: Parameters<typeof createChitti>[0]["harnesses"] = {
    codex: new FakeHarness("codex", 5, 0),
    claude: new FakeHarness("claude", 5, 0),
  },
  graceMs = 25,
) {
  const home = mkdtempSync(join(tmpdir(), "chitti-away-"));
  const reservation = reserveTestPort();
  const port = reservation.port;
  const chitti = createChitti({ home, toolsBaseUrl: `http://127.0.0.1:${port}`, harnesses });
  reservation.stop();
  const server = startHttp({
    port,
    host: "127.0.0.1",
    webDist: join(home, "no-web"),
    version: "test",
    chitti,
    whoIs: trustLocal,
  });
  const pushed: Record<string, string>[] = [];
  const push = startPush(
    chitti.log,
    {
      project: "test",
      send: async (_token, data) => {
        pushed.push(data);
        return "sent";
      },
    },
    () => {},
    chitti.presence,
    graceMs,
  );
  running.push(async () => {
    push.stop();
    server.stop(true);
    await chitti.close();
  });
  return { port, chitti, pushed };
}

function app(port: number, visible?: () => boolean) {
  const told: Record<string, string>[] = [];
  const client = createClient({ url: `ws://127.0.0.1:${port}/ws`, visible, onNotify: (data) => told.push(data) });
  running.push(async () => client.close());
  const until = async (ok: (s: AppState) => boolean) => {
    const deadline = Date.now() + 5_000;
    while (!ok(client.getSnapshot().state) && Date.now() < deadline) await Bun.sleep(10);
    expect(ok(client.getSnapshot().state)).toBe(true);
  };
  return { client, told, until };
}

const lastBot = (s: AppState, botId: string) => s.bots[botId]?.items.findLast((i) => i.kind === "bot");

test("with his web chat open nothing buzzes; once he leaves it, the phone hears the bot finished and reads its words from the Mac", async () => {
  const { port, pushed, chitti } = boot();
  const web = app(port);
  const phone = app(port);
  await web.client.send({ type: "bot.create", id: "inbox", about: "", apps: [] });
  await phone.client.send({
    type: "device.register",
    device: { id: "android-1", name: "Pixel", platform: "android", pushToken: "tok" },
  });
  web.client.onChat("inbox");
  await Bun.sleep(50);

  await web.client.send({ type: "chat.send", botId: "inbox", text: "Clear the promos" });
  await web.until((s) => Boolean(lastBot(s, "inbox")) && !s.bots.inbox!.turn);
  await Bun.sleep(50);
  expect(pushed.filter((d) => d.chitti_kind === "message")).toEqual([]);
  expect(phone.told).toEqual([]);

  web.client.onChat(null);
  await Bun.sleep(50);
  await phone.client.send({ type: "chat.send", botId: "inbox", text: "Now the newsletters" });
  await web.until((s) => lastBot(s, "inbox")?.text.includes("newsletters") === true && !s.bots.inbox!.turn);
  await Bun.sleep(50);
  const finished = lastBot(web.client.getSnapshot().state, "inbox")!;
  const itemAdded = (itemId: string) =>
    chitti.log.since(0).find((e) => e.type === "item.added" && e.item.id === itemId)!.seq;
  const expected = {
    chitti_kind: "message",
    updated_at: expect.any(String),
    bot_id: "inbox",
    item_id: finished.id,
    bot_name: "inbox",
    seq: String(itemAdded(finished.id)),
    key: "message:inbox",
    op: "show",
    loud: "true",
    ledger_id: chitti.log.noticeLedgerId,
  };
  expect(pushed.filter((d) => d.chitti_kind === "message")).toEqual([expected]);
  expect(phone.told).toEqual([expected]);
  expect(web.told).toEqual([expected]);

  const notice = await fetch(`http://127.0.0.1:${port}/api/bots/inbox/messages/${finished.id}/notice`);
  expect(await notice.json()).toEqual({
    title: "inbox",
    body: "Got it: Now the newsletters",
    face: expect.stringMatching(/\tdone$/),
    seq: itemAdded(finished.id),
    watching: false,
  });
  web.client.onChat("inbox");
  await Bun.sleep(50);
  const watched = await fetch(`http://127.0.0.1:${port}/api/bots/inbox/messages/${finished.id}/notice`);
  expect(((await watched.json()) as { watching: boolean }).watching).toBe(true);
  const missing = await fetch(`http://127.0.0.1:${port}/api/bots/inbox/messages/nope/notice`);
  expect(missing.status).toBe(404);
});

test("a message that looks like a code or password reaches the phone only as a nudge to open the chat", async () => {
  const { port } = boot();
  const web = app(port);
  await web.client.send({ type: "bot.create", id: "school", about: "", apps: [] });
  await web.client.send({ type: "chat.send", botId: "school", text: "Your Moodle verification code is 482913" });
  await web.until((s) => Boolean(lastBot(s, "school")) && !s.bots.school!.turn);
  const item = lastBot(web.client.getSnapshot().state, "school")!;
  const notice = await fetch(`http://127.0.0.1:${port}/api/bots/school/messages/${item.id}/notice`);
  const body = (await notice.json()) as { body: string };
  expect(body.body).toBe(PRIVATE_MESSAGE);
  expect(JSON.stringify(body)).not.toContain("482913");
});

test.each(["web", "android"])(
  "leaving the foreground chat during the grace period on %s releases the push",
  async (platform) => {
    const { port, pushed, chitti } = boot(undefined, 500);
    let foreground = true;
    const viewer = app(port, () => foreground);
    await viewer.client.send({ type: "bot.create", id: "inbox", about: "", apps: [] });
    await viewer.client.send({
      type: "device.register",
      device: { id: "android-1", name: "Pixel", platform: "android", pushToken: "tok" },
    });
    viewer.client.onChat("inbox");
    await viewer.until(() => chitti.presence.watching("inbox"));
    await viewer.client.send({ type: "chat.send", botId: "inbox", text: "Clear the promos" });
    await viewer.until((s) => Boolean(lastBot(s, "inbox")) && !s.bots.inbox!.turn);
    expect(pushed.filter((data) => data.chitti_kind === "message")).toEqual([]);
    if (platform === "web") viewer.client.onChat(null);
    else {
      foreground = false;
      viewer.client.onChat("inbox");
    }
    await viewer.until(() => !chitti.presence.watching("inbox"));
    await viewer.until(() => viewer.told.some((data) => data.chitti_kind === "message"));
    expect(pushed.filter((data) => data.chitti_kind === "message")).toEqual([
      expect.objectContaining({
        key: "message:inbox",
        item_id: lastBot(viewer.client.getSnapshot().state, "inbox")!.id,
        loud: "true",
      }),
    ]);
  },
);

test.each([
  ["pay", "approve: Pay the invoice"],
  ["submit", "submit: Submit the homework | My completed homework"],
])("a %s card alerts the phone while the chat is visible", async (action, text) => {
  const { port, pushed, chitti } = boot(undefined, 500);
  const viewer = app(port);
  await viewer.client.send({ type: "bot.create", id: "inbox", about: "", apps: [] });
  await viewer.client.send({
    type: "device.register",
    device: { id: "android-1", name: "Pixel", platform: "android", pushToken: "tok" },
  });
  viewer.client.onChat("inbox");
  await viewer.until(() => chitti.presence.watching("inbox"));
  await viewer.client.send({ type: "chat.send", botId: "inbox", text });
  await viewer.until((s) =>
    Object.values(s.cards).some(({ card }) => card.type === "approval" && card.action === action),
  );
  const card = Object.values(viewer.client.getSnapshot().state.cards)[0]!;
  expect(pushed.filter((data) => data.chitti_kind === "alert")).toEqual([
    expect.objectContaining({ key: `card:${card.id}`, seq: String(card.postedSeq), loud: "true", urgent: "true" }),
  ]);
});

test("closing the chat's socket counts as leaving it", async () => {
  const { port, chitti } = boot();
  const web = app(port);
  await web.client.send({ type: "bot.create", id: "inbox", about: "", apps: [] });
  web.client.onChat("inbox");
  await Bun.sleep(50);
  expect(chitti.presence.watching("inbox")).toBe(true);
  web.client.close();
  await Bun.sleep(50);
  expect(chitti.presence.watching("inbox")).toBe(false);
});

test("OneBuzzPerAlert: a phone that syncs during the hold can receive the same numbered alert on both transports", async () => {
  const { port, chitti, pushed } = boot(undefined, 200);
  const received: Notice[] = [];
  const client = createClient({
    url: `ws://127.0.0.1:${port}/ws`,
    onNotice: (notice) => received.push(notice),
    onNotices: () => {},
  });
  running.push(async () => client.close());
  await client.send({ type: "bot.create", id: "inbox", about: "", apps: [] });
  await client.send({
    type: "device.register",
    device: { id: "android-pixel", name: "Pixel", platform: "android", pushToken: "tok" },
  });
  postCard(
    chitti.log,
    "inbox",
    "inbox-question",
    {
      type: "question",
      prompt: "Which folder?",
      options: [{ key: "A", label: "Archive" }],
    },
    { kind: "message" },
  );
  const synced = Promise.withResolvers<NoticesMessage>();
  const phone = createClient({ url: `ws://127.0.0.1:${port}/ws`, onNotices: synced.resolve });
  running.push(async () => phone.close());
  const snapshot = await synced.promise;
  expect(snapshot.latest.find(({ key }) => key === "card:inbox-question")?.loud).toBe(false);
  expect(pushed).toEqual([]);
  const deadline = Date.now() + 2000;
  while (!received.length && Date.now() < deadline) await Bun.sleep(10);
  expect(received).toEqual([
    {
      key: "card:inbox-question",
      seq: expect.any(Number),
      op: "show",
      kind: "alert",
      loud: true,
      data: expect.objectContaining({ title: "Which folder?" }),
    },
  ]);
  expect(received[0]!.seq).toBeGreaterThan(snapshot.asOf);
  expect(pushed).toEqual([noticeData(received[0]!)]);
});

test("ClosedAlertNeverShows: hello after a missed close fences late deliveries with the current log seq", async () => {
  const { port, chitti } = boot();
  const web = app(port);
  await web.client.send({ type: "bot.create", id: "inbox", about: "", apps: [] });
  const post = (id: string) =>
    postCard(
      chitti.log,
      "inbox",
      id,
      {
        type: "question",
        prompt: id,
        options: [{ key: "A", label: "Archive" }],
      },
      { kind: "message" },
    );
  post("closed");
  post("open");
  closeCard(chitti.log, "closed", { status: "withdrawn", why: "stopped", by: "chitti", via: "chitti" });
  const sync = Promise.withResolvers<NoticesMessage>();
  const phone = createClient({
    url: `ws://127.0.0.1:${port}/ws`,
    onNotices: sync.resolve,
  });
  running.push(async () => phone.close());
  const { ledgerId, asOf, latest } = await sync.promise;
  expect(ledgerId).toBe(chitti.log.noticeLedgerId);
  expect(asOf).toBe(chitti.log.state().seq);
  expect(latest.map(({ key, loud }) => ({ key, loud }))).toEqual([
    { key: "card:open", loud: false },
    { key: "live", loud: false },
  ]);
});

test("failed chat, worker and scheduled runs each alert once and point at their chat items", async () => {
  class FailingHarness extends FakeHarness {
    override async run(request: TurnRequest, emit: (event: HarnessEvent) => void): Promise<TurnResult> {
      if (request.text.includes('On "Worker task"')) return super.run(request, emit);
      return { session: "fixture", status: "failed", error: "Private fixture error" };
    }
  }

  const { port, chitti, pushed } = boot({ claude: new FailingHarness("claude") });
  const web = app(port);
  await web.client.send({ type: "bot.create", id: "inbox", about: "", apps: [] });
  await web.client.send({
    type: "device.register",
    device: { id: "android-1", name: "Pixel", platform: "android", pushToken: "tok" },
  });
  const failures = () => pushed.filter((d) => d.chitti_kind === "routine-failed");
  await web.client.send({ type: "chat.send", botId: "inbox", text: "Check the inbox" });
  await web.until((s) => !s.bots.inbox?.turn && s.bots.inbox?.items.some(({ kind }) => kind === "error") === true);
  const error = chitti.log.state().bots.inbox!.items.find(({ kind }) => kind === "error")!;
  expect(failures()).toMatchObject([{ title: "inbox's run failed", loud: "true", path: `/b/inbox?item=${error.id}` }]);

  web.client.onChat("inbox");
  await web.until(() => chitti.presence.watching("inbox"));
  chitti.runner.work("inbox", { brief: "Worker task", helper: "opus" });
  await web.until(() => failures().length === 2);
  const trail = chitti.log.state().bots.inbox!.items.find(({ kind }) => kind === "steps")!;
  expect(failures()[1]).toMatchObject({
    title: "inbox's run failed",
    loud: "false",
    path: `/b/inbox?item=${trail.id}`,
  });

  web.client.onChat(null);
  await web.until(() => !chitti.presence.watching("inbox"));
  await chitti.runner.runRoutine(
    "inbox",
    {
      routineId: "scheduled-check",
      title: "Inbox check",
      causes: [{ type: "schedule", sourceId: "scheduled-check:1" }],
    },
    "Run the scheduled check",
  );
  await web.until(() => failures().length === 3);
  const routineError = chitti.log.state().bots.inbox!.items.findLast(({ kind }) => kind === "error")!;
  expect(routineError.id).not.toBe(error.id);
  expect(failures()[2]).toMatchObject({
    title: "inbox's routine failed",
    loud: "true",
    path: `/b/inbox?item=${routineError.id}`,
  });
  expect(failures()).toHaveLength(3);
});
