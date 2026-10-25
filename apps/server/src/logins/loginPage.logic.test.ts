import { expect, test } from "bun:test";
import { readLoginPage } from "./loginPage.logic.ts";

const none = { password: false, username: false, code: false };

test("a Microsoft number match is a phone step and shows its number", () => {
  expect(
    readLoginPage(
      none,
      "Approve sign in request\nOpen your Authenticator app, and enter the number shown to sign in.\n42\nNo numbers in your app?",
    ),
  ).toEqual({ ...none, login: false, sms: false, phone: true, number: "42" });
});

test("a Duo push is a phone step, and the phone's last digits are not taken as a number", () => {
  expect(readLoginPage(none, 'Check for a Duo Push\nSent to "Android" (•••-•••-4282)\nOther options')).toEqual({
    ...none,
    login: false,
    sms: false,
    phone: true,
    sentTo: '"Android" (•••-•••-4282)',
  });
});

test("a Google prompt is a phone step", () => {
  expect(
    readLoginPage(
      none,
      "2-Step Verification\nCheck your Pixel 9\nGoogle sent a notification. Tap Yes on the notification",
    ).phone,
  ).toBe(true);
});

test("a texted code page is an SMS step that says where it went", () => {
  expect(readLoginPage({ ...none, code: true }, "Check your messages\nWe texted a code to •••-4282.")).toEqual({
    ...none,
    code: true,
    login: false,
    sms: true,
    phone: false,
    sentTo: "•••-4282",
  });
});

test("an authenticator code page is not SMS, and a password page is a login", () => {
  expect(readLoginPage({ ...none, code: true }, "Enter the 6-digit code from your authenticator app")).toMatchObject({
    sms: false,
    phone: false,
  });
  expect(readLoginPage({ password: true, username: true, code: false }, "Sign in to Cengage")).toMatchObject({
    login: true,
    phone: false,
  });
});
