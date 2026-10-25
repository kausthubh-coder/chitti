import { expect, test } from "bun:test";
import { exactHost, hostOf, matchesHost, siteOf } from "./hosts.logic.ts";

test("a saved login only matches the exact host, never a sibling or lookalike", () => {
  expect(hostOf("https://login.tailscale.com/a/991d970150")).toBe("login.tailscale.com");
  expect(exactHost("login.cengage.com", "https://login.cengage.com/signin")).toBe(true);
  expect(exactHost("cengage.com", "login.cengage.com")).toBe(false);
  expect(exactHost("moodle.school.edu", "sso.school.edu")).toBe(false);
  expect(exactHost("cengage.com", "cengage.com.evil.io")).toBe(false);
  expect(exactHost("www.cengage.com", "cengage.com")).toBe(false);
  expect(exactHost("co.uk", "co.uk")).toBe(false);
  expect(exactHost("github.io", "github.io")).toBe(false);
  expect(exactHost("localhost", "localhost")).toBe(true);
  expect(hostOf("https://cengage.com@evil.com")).toBeNull();
  expect(hostOf("ftp://cengage.com")).toBeNull();
});

test("page watchers group sites using the public and private suffix lists", () => {
  expect(matchesHost("login.tailscale.com", "tailscale.com")).toBe(true);
  expect(matchesHost("bbc.co.uk", "news.bbc.co.uk")).toBe(true);
  expect(matchesHost("bbc.co.uk", "other.co.uk")).toBe(false);
  expect(siteOf("login.school.k12.ak.us")).toBe("school.k12.ak.us");
  expect(matchesHost("one.github.io", "two.github.io")).toBe(false);
  expect(matchesHost("one.blogspot.com", "two.blogspot.com")).toBe(false);
});
