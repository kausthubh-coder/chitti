import { expect, test } from "bun:test";
import { loginLine, loginStatus, movedLogin, newSubscriptionId } from "./subscriptions.logic.ts";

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

test("moving a login swaps it with its neighbor and stops at the ends", () => {
  expect(movedLogin(["a", "b", "c"], "b", -1)).toEqual(["b", "a", "c"]);
  expect(movedLogin(["a", "b", "c"], "b", 1)).toEqual(["a", "c", "b"]);
  expect(movedLogin(["a", "b", "c"], "a", -1)).toEqual(["a", "b", "c"]);
  expect(movedLogin(["a", "b", "c"], "c", 1)).toEqual(["a", "b", "c"]);
});

test("a new login takes the first free id", () => {
  const login = (id: string) => ({ id, harness: "claude" as const, name: id, folder: null });
  expect(newSubscriptionId([login("claude"), login("claude-3")], "claude")).toBe("claude-2");
});
