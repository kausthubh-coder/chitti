import { expect, test } from "bun:test";
import { accountRows, accountTitle, connectTitle, freeAccountName } from "./connections.logic.ts";
import type { ConnectionAccount, ConnectionApp } from "./protocol.ts";

const account = (name: string, health: ConnectionAccount["health"]): ConnectionAccount => ({
  name,
  label: name === "main" ? null : name,
  identity: null,
  health,
  problem: health === "working" ? null : "problem",
  checkedAt: null,
});

const app = (key: string, name: string, accounts: ConnectionAccount[]): ConnectionApp => ({
  key,
  name,
  about: null,
  accounts,
});

const apps = [
  app("posthog", "PostHog", [account("main", "failing")]),
  app("gmail", "Gmail", [account("school", "signin"), account("personal", "working")]),
  app("cf", "Cloudflare", []),
  app("neon", "Neon", []),
];

test("accounts that need him come first: sign-in, then failing, then working", () => {
  expect(accountRows(apps).map((r) => `${r.app.key}/${r.account.name}`)).toEqual([
    "gmail/school",
    "posthog/main",
    "gmail/personal",
  ]);
});

test("an app's only main account is called by the app's name; others add the account", () => {
  const rows = accountRows(apps);
  expect(rows.map(accountTitle)).toEqual(["Gmail · school", "PostHog", "Gmail · personal"]);
});

test("accounts without his own name show their address once there are two", () => {
  const gmail = app("gmail", "Gmail", [
    { ...account("main", "working"), identity: "k@example.com" },
    { ...account("main-2", "working"), label: null, identity: "k@school.example.edu" },
    { ...account("main-3", "working"), label: "Work", identity: "k@work.example.com" },
  ]);
  expect(accountRows([gmail]).map(accountTitle)).toEqual([
    "Gmail · k@example.com",
    "Gmail · k@school.example.edu",
    "Gmail · Work",
  ]);
});

test("a new account gets the first free name", () => {
  expect(freeAccountName([])).toBe("main");
  expect(freeAccountName(["main", "school"])).toBe("main-2");
  expect(freeAccountName(["main", "main-2"])).toBe("main-3");
});

test("a card for another account says so", () => {
  const target = { kind: "app" as const, app: "gmail", name: "Gmail", about: null };
  expect(connectTitle({ type: "connect", why: "", target })).toBe("Connect Gmail");
  expect(connectTitle({ type: "connect", why: "", target: { ...target, another: true } })).toBe(
    "Connect another Gmail",
  );
});
