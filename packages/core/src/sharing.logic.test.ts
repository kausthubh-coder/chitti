import { expect, test } from "bun:test";
import { mcpApp } from "./mcp.logic.ts";
import type { Bot } from "./protocol.ts";
import { accessTo } from "./sharing.logic.ts";
import { emptyState } from "./state.logic.ts";

test("a bot gets a custom server and gives it back without touching its other apps", () => {
  const item = mcpApp("linear");
  const { may, change } = accessTo(emptyState(), null, item);
  const bot = { id: "inbox", apps: ["gmail/school"] } as Bot;
  expect(may(bot)).toBe(false);
  expect(change(bot, true)).toEqual({ type: "bot.update", botId: "inbox", patch: { apps: ["gmail/school", item] } });
  const holder = { ...bot, apps: ["gmail/school", item] };
  expect(may(holder)).toBe(true);
  expect(change(holder, false)).toEqual({ type: "bot.update", botId: "inbox", patch: { apps: ["gmail/school"] } });
});
