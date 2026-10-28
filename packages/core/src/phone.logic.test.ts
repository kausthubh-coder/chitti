import { expect, test } from "bun:test";
import { hideCodes, phoneFor, phoneRuleFor, togglePhoneApp } from "./phone.logic.ts";
import type { Device } from "./protocol.ts";

test("codes are hidden only in texts that talk about codes", () => {
  expect(hideCodes("Your Chase verification code is 123456. Don't share it.")).toBe(
    "Your Chase verification code is [code hidden]. Don't share it.",
  );
  expect(hideCodes("G-482913 is your Google verification code.")).toBe(
    "G-[code hidden] is your Google verification code.",
  );
  expect(hideCodes("Use 4829-1337 to sign in")).toBe("Use [code hidden] to sign in");
  expect(hideCodes("Your Microsoft verification code is X7K9Q2")).toBe(
    "Your Microsoft verification code is [code hidden]",
  );
  expect(hideCodes("482913", "Verification code 482913")).toBe("[code hidden]");
  expect(hideCodes("Your order 12345678 shipped. Total $1250.00")).toBe("Your order 12345678 shipped. Total $1250.00");
  expect(hideCodes("Your login code is ready; you owe $1250.00 or 12.5%")).toBe(
    "Your login code is ready; you owe $1250.00 or 12.5%",
  );
});

test("phone rules fall back to safe defaults per plugin", () => {
  const rules = { "phone.calendar:write": "ask" as const };
  expect(phoneRuleFor({ rules }, "calendar", "write")).toBe("ask");
  expect(phoneRuleFor({ rules }, "calendar", "read")).toBe("allow");
  expect(phoneRuleFor({ rules }, "messages", "send")).toBe("ask");
  expect(phoneRuleFor({ rules }, "calendar", "delete")).toBe("ask");
  expect(phoneRuleFor({ rules }, "alarms", "delete")).toBe("allow");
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
