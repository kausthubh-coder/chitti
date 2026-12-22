import { expect, test } from "bun:test";
import { canUse, defaultAccount, toggleAccount } from "./access.logic.ts";

const both = ["kausthubh", "school"];

test("access to an app covers all its accounts; access to one account covers only that one", () => {
  expect(canUse(["gmail"], "gmail", "school")).toBe(true);
  expect(canUse(["gmail/school"], "gmail", "school")).toBe(true);
  expect(canUse(["gmail/school"], "gmail", "kausthubh")).toBe(false);
  expect(canUse(["drive"], "gmail", "school")).toBe(false);
});

test("turning accounts on and off keeps one entry per app when every account is on", () => {
  expect(toggleAccount(["drive"], "gmail", "school", both)).toEqual(["drive", "gmail/school"]);
  expect(toggleAccount(["drive", "gmail/school"], "gmail", "kausthubh", both)).toEqual(["drive", "gmail"]);
  expect(toggleAccount(["gmail", "drive"], "gmail", "school", both)).toEqual(["drive", "gmail/kausthubh"]);
  expect(toggleAccount(["gmail/kausthubh"], "gmail", "kausthubh", both)).toEqual([]);
  expect(toggleAccount([], "gmail", "kausthubh", ["kausthubh"])).toEqual(["gmail"]);
});

test("a bot's default is the one he picked while the bot may still use it", () => {
  const bot = { apps: ["gmail"], defaultAccounts: { gmail: "school" } };
  expect(defaultAccount(bot, "gmail", both)).toBe("school");
  expect(defaultAccount({ ...bot, apps: ["gmail/kausthubh"] }, "gmail", both)).toBe("kausthubh");
  expect(defaultAccount({ apps: ["gmail"] }, "gmail", both)).toBe("kausthubh");
  expect(defaultAccount({ apps: [] }, "gmail", both)).toBeNull();
});
