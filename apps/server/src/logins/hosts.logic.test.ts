import { expect, test } from "bun:test";
import { hostOf, matchesHost } from "./hosts.logic.ts";

test("a saved login matches any page on the same site, never a lookalike", () => {
  expect(hostOf("https://login.tailscale.com/a/991d970150")).toBe("login.tailscale.com");
  expect(hostOf("google.com")).toBe("google.com");
  expect(matchesHost("login.tailscale.com", "tailscale.com")).toBe(true);
  expect(matchesHost("moodle.school.edu", "sso.school.edu")).toBe(true);
  expect(matchesHost("tailscale.com", "tailscale.com.evil.io")).toBe(false);
  expect(matchesHost("bbc.co.uk", "news.bbc.co.uk")).toBe(true);
  expect(matchesHost("bbc.co.uk", "other.co.uk")).toBe(false);
});
