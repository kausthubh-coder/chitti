import { expect, test } from "bun:test";
import { sentToOf } from "./loginPage.logic.ts";

test("a texted or emailed code says where it went", () => {
  expect(sentToOf("Check your messages\nWe texted a code to •••-4282.")).toBe("•••-4282");
  expect(sentToOf("We sent a verification code to k•••@ncsu.edu.")).toBe("k•••@ncsu.edu");
  expect(sentToOf('Check for a Duo Push\nSent to "Android" (•••-•••-4282)\nOther options')).toBe(
    '"Android" (•••-•••-4282)',
  );
});

test("a page that names no destination has none", () => {
  expect(sentToOf("Enter the 6-digit code from your authenticator app")).toBeUndefined();
  expect(sentToOf("Sign in to Cengage")).toBeUndefined();
});
