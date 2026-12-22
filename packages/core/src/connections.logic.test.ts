import { expect, test } from "bun:test";
import { accountRows, accountTitle, addable, addGroups } from "./connections.logic.ts";
import type { ConnectionAccount, ConnectionApp } from "./protocol.ts";

const account = (name: string, health: ConnectionAccount["health"]): ConnectionAccount => ({
  name,
  identity: null,
  health,
  problem: health === "working" ? null : "problem",
  checkedAt: null,
});

const app = (key: string, name: string, accounts: ConnectionAccount[], featured = true): ConnectionApp => ({
  key,
  name,
  accounts,
  featured,
});

const apps = [
  app("posthog", "PostHog", [account("main", "failing")]),
  app("gmail", "Gmail", [account("school", "signin"), account("personal", "working")]),
  app("cf", "Cloudflare", []),
  app("neon", "Neon", [], false),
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

test("the add sheet lists new popular apps, then apps he already has, then the rest", () => {
  const groups = addGroups(apps);
  expect({
    popular: groups.popular.map((a) => a.key),
    yours: groups.yours.map((a) => a.key),
    more: groups.more.map((a) => a.key),
  }).toEqual({ popular: ["cf"], yours: ["gmail", "posthog"], more: ["neon"] });
  expect(addable(apps).map((a) => a.key)).toEqual(["cf", "gmail", "posthog", "neon"]);
});

test("the add picker keeps supported apps discoverable by group", () => {
  const groups = addGroups([
    app("gmail", "Gmail", []),
    app("github", "GitHub", [], false),
    app("drive", "Drive", [account("school", "working")]),
  ]);
  expect(groups.popular.map(({ key }) => key)).toEqual(["gmail"]);
  expect(groups.yours.map(({ key }) => key)).toEqual(["drive"]);
  expect(groups.more.map(({ key }) => key)).toEqual(["github"]);
});
