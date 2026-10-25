import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openEventLog } from "../events/eventLog.ts";
import { startPush } from "./push.ts";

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
      prefers: null,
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
