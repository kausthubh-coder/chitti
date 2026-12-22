import { expect, test } from "bun:test";
import { loginLine, loginStatus } from "./subscriptions.logic.ts";

test("a login reads as its plan and account, with a status only when it can't work", () => {
  expect(loginLine({ plan: "prolite", account: "me@example.test" })).toBe("Prolite · me@example.test");
  expect(loginLine({ plan: null, account: null })).toBe("");
  const clock = () => "7 PM";
  expect(loginStatus({ signedIn: true, backAt: null }, clock)).toBeNull();
  expect(loginStatus({ signedIn: null, backAt: null }, clock)).toBeNull();
  expect(loginStatus({ signedIn: true, backAt: 1 }, clock)).toBe("Out until 7 PM");
  expect(loginStatus({ signedIn: false, backAt: null }, clock)).toBe("Signed out");
  expect(loginStatus({ signedIn: false, backAt: null, signIn: { url: "https://x.test" } }, clock)).toBe("Signing in");
});
