import { expect, test } from "bun:test";
import { mcpApp } from "./mcp.logic.ts";
import type { Bot } from "./protocol.ts";
import { accessTo, sharedRules } from "./sharing.logic.ts";
import { emptyState } from "./state.logic.ts";

const offered = (app: string, kind: string) =>
  sharedRules(emptyState(), app)
    .find((rule) => rule.kind === kind)
    ?.choices.map(({ value }) => value);

test("a merge can ask or never happen, and can't be set to go ahead by itself", () => {
  expect(offered("plugin.t3", "send")).toEqual(["asks", "never"]);
  expect(offered("plugin.t3", "read")).toEqual(["does", "asks", "never"]);
});

test("sending from an account always asks, and a text from his phone can be allowed", () => {
  expect(offered("gmail", "send")).toEqual(["asks"]);
  expect(offered("phone.messages", "send")).toEqual(["does", "asks", "never"]);
});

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
