import { expect, test } from "bun:test";
import { looksSecret, phoneFor, togglePhoneApp } from "./phone.logic.ts";
import type { Device, RuleKind } from "./protocol.ts";
import { saysFor } from "./rules.logic.ts";
import { appRule } from "./testRules.ts";

test("messages about codes or passwords are recognized, whatever the code looks like", () => {
  for (const text of [
    "Your Chase verification code is 123456. Don't share it.",
    "G-482913 is your Google verification code.",
    "Your verification code is ABCDEF",
    "Your temporary password is sunflower",
    "Use 482913 to log in to your account",
    "Your Microsoft security code is X7K9Q2",
    "Your one-time PIN: 7731",
    "Use 482913 to log into your account",
    "Use ABCDEF to sign into your account",
    "Your authentication token is ABCDEF",
    "Authenticator: 123 456",
  ])
    expect(looksSecret(text)).toBe(true);
  for (const text of [
    "Your order 12345678 shipped. Total $1250.00",
    "Dinner at 7? Bring the 2 bags",
    "Package delivered",
  ])
    expect(looksSecret(text)).toBe(false);
});

test("phone rules fall back to safe defaults per plugin", () => {
  const rules = { edit: appRule("phone.calendar", "edit", "asks") };
  const says = (plugin: string, kind: RuleKind) => saysFor({ rules }, `phone.${plugin}`, kind);
  expect(says("calendar", "edit")).toBe("asks");
  expect(says("calendar", "read")).toBe("does");
  expect(says("messages", "send")).toBe("asks");
  expect(says("calendar", "delete")).toBe("asks");
  expect(says("alarms", "delete")).toBe("does");
});

test("the newest Android phone answers for the plugins it turned on", () => {
  const device = (id: string, at: number, plugins: string[]): Device => ({
    id,
    name: id,
    platform: "android",
    pushToken: null,
    plugins,
    at,
  });
  const devices = {
    old: device("old", 1, ["calendar", "location"]),
    pixel: device("pixel", 2, ["calendar"]),
    web: { id: "web", name: "web", platform: "web" as const, pushToken: null, at: 3 },
  };
  expect(phoneFor({ devices }, "calendar")?.id).toBe("pixel");
  expect(phoneFor({ devices }, "location")).toBeNull();
});

test("giving a bot a phone plugin is a toggle on its apps", () => {
  expect(togglePhoneApp(["gmail"], "calendar")).toEqual(["gmail", "phone.calendar"]);
  expect(togglePhoneApp(["gmail", "phone.calendar"], "calendar")).toEqual(["gmail"]);
});

test("a newer device with no phone plugins doesn't take over from the phone that has them", () => {
  const device = (id: string, at: number, plugins: string[]): Device => ({
    id,
    name: id,
    platform: "android",
    pushToken: null,
    at,
    plugins,
  });
  const devices = { pixel: device("pixel", 1, ["alarms"]), emulator: device("emulator", 2, []) };
  expect(phoneFor({ devices }, "alarms")?.id).toBe("pixel");
});
