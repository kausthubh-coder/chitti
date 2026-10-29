import { expect, test } from "bun:test";
import { type CookieMeta, chromeExpiry, signedInSites } from "./sessions.logic.ts";

const NOW = Date.UTC(2026, 9, 29);
const DAY = 86_400_000;
const cookie = (domain: string, name: string, httpOnly: boolean, expiresAt: number | null = NOW + DAY): CookieMeta => ({
  domain,
  name,
  httpOnly,
  expiresAt,
});

test("a site counts as signed in when it holds an HttpOnly session or auth cookie, grouped by site", () => {
  const sites = signedInSites(
    [
      cookie(".google.com", "__Secure-1PSID", true, NOW + 300 * DAY),
      cookie("accounts.google.com", "LSID", true, NOW + 200 * DAY),
      cookie("github.com", "_gh_sess", true, null),
      cookie(".login.microsoftonline.com", "ESTSAUTHPERSISTENT", true, NOW + 30 * DAY),
      cookie("moodle-courses2527.wolfware.ncsu.edu", "MoodleSession", true, null),
      cookie("app.kriyan.app", "__session", false, NOW + 7 * DAY),
    ],
    NOW,
  );
  expect(sites).toEqual([
    { site: "github.com", expiresAt: null },
    { site: "google.com", expiresAt: NOW + 300 * DAY },
    { site: "kriyan.app", expiresAt: NOW + 7 * DAY },
    { site: "microsoftonline.com", expiresAt: NOW + 30 * DAY },
    { site: "ncsu.edu", expiresAt: null },
  ]);
});

test("trackers, script-set lookalikes and expired cookies don't count", () => {
  const sites = signedInSites(
    [
      cookie(".stackadapt.com", "sa-user-id", false),
      cookie(".linkedin.com", "UserMatchHistory", false),
      cookie(".gitlab.com", "super_sidebar_collapsed", true),
      cookie(".twitter.com", "_twsid", false),
      cookie(".trustpilot.com", "aws-waf-token", false),
      cookie(".github.com", "logged_in", false),
      cookie("example.com", "app_session", true, NOW - 1),
    ],
    NOW,
  );
  expect(sites).toEqual([]);
});

test("Chrome stores expiry as microseconds since 1601; a cookie without one has no expiry", () => {
  const at = Date.UTC(2027, 9, 24, 22, 41, 9, 85);
  expect(chromeExpiry((at + 11_644_473_600_000) * 1000, true)).toBe(at);
  expect(chromeExpiry(0, false)).toBeNull();
});
