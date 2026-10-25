import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openEventLog } from "../events/eventLog.ts";
import { chatTools } from "./chatTools.ts";

test("a reply the bot writes with a tag in it reaches him without the tag", async () => {
  const log = openEventLog(join(mkdtempSync(join(tmpdir(), "chitti-chat-")), "e.sqlite"));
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
    type: "item.added",
    item: { kind: "user", id: "1a2b3c4d-9999", botId: "inbox", at: 1, text: "Which promos?" },
  });
  const [, reply] = chatTools(log, () => "m1");
  const ctx = { botId: "inbox", signal: new AbortController().signal };
  expect(await reply!.run({ message: "[msg 1a2b3c4d]", text: "[msg 1a2b3c4d] The Medium ones." }, ctx)).toBe(
    "Posted your reply.",
  );
  expect(await reply!.run({ message: "1a2b3c4d", text: "[msg 1a2b3c4d]" }, ctx)).toBe(
    "Write the reply itself in text.",
  );
  expect(log.state().bots.inbox!.items.at(-1)).toMatchObject({
    kind: "bot",
    text: "The Medium ones.",
    replyTo: { id: "1a2b3c4d-9999", from: "you", text: "Which promos?" },
  });
  log.close();
});
