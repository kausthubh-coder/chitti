import { afterEach, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@chitti/core/client";
import { type AppState, NoticesMessage } from "@chitti/core/protocol";
import { createChitti } from "../app.ts";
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

type Harnesses = Parameters<typeof createChitti>[0]["harnesses"];

async function boot(harnesses: Harnesses, noticeGraceMs = 25) {
  const home = mkdtempSync(join(tmpdir(), "chitti-away-"));
  const reservation = reserveTestPort();
  const port = reservation.port;
  const chitti = createChitti({ home, toolsBaseUrl: `http://127.0.0.1:${port}`, harnesses, noticeGraceMs });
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
  const push = startPush(chitti.log, chitti.notices, {
    project: "test",
    send: async (_token, data) => {
      if (data.bot_id) pushed.push(data);
      return "sent";
    },
  });
  running.push(async () => {
    push.stop();
    server.stop(true);
    await chitti.close();
  });
  const web = app(port);
  await web.client.send({ type: "bot.create", id: "inbox", job: "", apps: [] });
  await web.client.send({
    type: "device.register",
    device: { id: "android-1", name: "Pixel", platform: "android", pushToken: "tok" },
  });
  const tray = async () => {
    const response = await fetch(`http://127.0.0.1:${port}/api/notices`);
    return NoticesMessage.parse(await response.json()).bots;
  };
  return { port, chitti, pushed, web, tray };
}

function app(port: number, onNotices?: (notices: NoticesMessage) => void) {
  const client = createClient({ url: `ws://127.0.0.1:${port}/ws`, onNotices });
  running.push(async () => client.close());
  const until = async (ok: (s: AppState) => boolean) => {
    const deadline = Date.now() + 5_000;
    while (!ok(client.getSnapshot().state) && Date.now() < deadline) await Bun.sleep(10);
    expect(ok(client.getSnapshot().state)).toBe(true);
  };
  const idle = (text: string) =>
    until(({ bots }) => !bots.inbox!.turn && bots.inbox!.items.some((i) => i.kind === "bot" && i.text.includes(text)));
  return { client, until, idle };
}

test("a chat read on the web never buzzes the phone; away, the phone gets the words from the Mac, and reading clears them there", async () => {
  const { port, pushed, web, tray } = await boot({ claude: new FakeHarness("claude", 5, 0) }, 150);
  const synced: NoticesMessage[] = [];
  app(port, (notices) => synced.push(notices));
  web.client.onChat("inbox");
  const off = web.client.subscribe(() => web.client.chatSeen("inbox"));
  await web.client.send({ type: "chat.send", botId: "inbox", text: "Clear the promos" });
  await web.idle("promos");
  await Bun.sleep(300);
  expect(pushed).toEqual([]);
  expect(await tray()).toEqual([]);

  off();
  await web.client.send({ type: "chat.send", botId: "inbox", text: "Now the newsletters" });
  await web.idle("newsletters");
  await Bun.sleep(300);
  expect(pushed).toHaveLength(1);
  expect(JSON.stringify(pushed)).not.toContain("newsletters");
  const [notice] = await tray();
  expect(notice?.lines.map(({ from, text }) => [from, text])).toEqual([
    ["you", "Now the newsletters"],
    ["bot", "Got it: Now the newsletters"],
  ]);
  expect(synced.at(-1)?.bots).toEqual([notice!]);

  web.client.onChat("inbox");
  web.client.chatSeen("inbox");
  await Bun.sleep(150);
  expect(await tray()).toEqual([]);
  expect(synced.at(-1)?.bots).toEqual([]);
  expect(pushed).toHaveLength(1);
});

test("failed chat, worker and scheduled runs each alert once and point at their chat items", async () => {
  class FailingHarness extends FakeHarness {
    override async run(request: TurnRequest, emit: (event: HarnessEvent) => void): Promise<TurnResult> {
      if (request.text.includes('On "Worker task"')) return super.run(request, emit);
      return { session: "fixture", status: "failed", error: "Private fixture error" };
    }
  }
  const { chitti, pushed, web, tray } = await boot({ claude: new FailingHarness("claude") });
  const failures = () => pushed.filter(({ short }) => short === "ran into a problem");
  const failure = async (alerts: number) => {
    await web.until(() => failures().length === alerts);
    const [notice] = await tray();
    expect(notice).toMatchObject({ short: "ran into a problem" });
    expect(JSON.stringify(notice)).not.toContain("Private fixture error");
    web.client.chatSeen("inbox");
    await web.until((s) => (s.bots.inbox!.readAt ?? 0) >= notice!.at);
    return notice!;
  };
  const items = () => chitti.log.state().bots.inbox!.items;
  await web.client.send({ type: "chat.send", botId: "inbox", text: "Check the inbox" });
  expect((await failure(1)).path).toBe(`/b/inbox?item=${items().find(({ kind }) => kind === "error")!.id}`);

  chitti.runner.work("inbox", { brief: "Worker task", helper: "opus" });
  expect((await failure(2)).path).toBe(`/b/inbox?item=${items().find(({ kind }) => kind === "steps")!.id}`);

  await web.idle('On "Worker task"');
  web.client.chatSeen("inbox");
  await web.until(({ bots }) => (bots.inbox!.readAt ?? 0) >= bots.inbox!.items.at(-1)!.at);
  chitti.log.append({
    type: "routine.added",
    routine: {
      id: "scheduled-check",
      botId: "inbox",
      title: "Inbox check",
      prompt: "Run the scheduled check",
      schedule: { kind: "weekly", days: [1], time: "08:00" },
      enabled: false,
      createdAt: 0,
      lastRunAt: null,
    },
  });
  await chitti.runner.runRoutine(
    "inbox",
    {
      routineId: "scheduled-check",
      title: "Inbox check",
      causes: [{ type: "schedule", sourceId: "scheduled-check:1" }],
    },
    "Run the scheduled check",
  );
  const routine = await failure(3);
  expect(routine.path).toBe(`/b/inbox?item=${items().findLast(({ kind }) => kind === "error")!.id}`);
  expect(routine.lines.filter(({ from }) => from === "bot")).toHaveLength(1);
  await Bun.sleep(100);
  expect(failures()).toHaveLength(3);
});
