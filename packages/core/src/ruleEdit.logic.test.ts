import { expect, test } from "bun:test";
import type { Rule } from "./protocol.ts";
import { kindChoices, lastUsed, ruleGroups, whereChoices, withoutRules } from "./ruleEdit.logic.ts";
import { applyEvent, emptyState } from "./state.logic.ts";
import { appRule, saved, siteRule } from "./testRules.ts";

const places = (rule: Pick<Rule, "where">) => whereChoices(rule.where).map(({ label }) => label);

test("Change can widen a site to its pages, its whole domain, then anywhere", () => {
  expect(places({ where: { type: "site", site: "https://jobs.lever.co" } })).toEqual([
    "On jobs.lever.co",
    "On any jobs.lever.co page",
    "On any lever.co page",
    "Anywhere",
  ]);
  expect(places({ where: { type: "site", site: "https://www.linkedin.com" } })).toEqual([
    "On www.linkedin.com",
    "On any linkedin.com page",
    "Anywhere",
  ]);
  expect(places({ where: { type: "app", app: "gmail", account: "school" } })).toEqual([
    "In Gmail (school)",
    "In Gmail",
    "Anywhere",
  ]);
});

test("a page on this Mac, a Mac app and a shared public suffix don't widen to a domain", () => {
  expect(places({ where: { type: "site", site: "http://127.0.0.1:3000" } })).toEqual(["On 127.0.0.1:3000", "Anywhere"]);
  expect(places({ where: { type: "site", site: "com.apple.mail" } })).toEqual(["In com.apple.mail", "Anywhere"]);
  expect(places({ where: { type: "site", site: "https://shop.co.uk" } })).toEqual([
    "On shop.co.uk",
    "On any shop.co.uk page",
    "Anywhere",
  ]);
});

test("an app offers only what its tools can do", () => {
  const labels = (app: string) =>
    kindChoices({ says: "asks", botId: null, kinds: [], where: { type: "app", app } }).map(({ label }) => label);
  expect(labels("plugin.t3")).toEqual(["Read threads", "Merge a pull request"]);
  expect(labels("gmail")).toEqual(["Read and search", "Draft, edit and label", "Send", "Delete"]);
});

test("what happens without a rule is said in words", () => {
  expect(withoutRules("gmail")).toBe(
    "Read and search · Draft, edit and label: goes ahead. Send: asks you. Delete: never.",
  );
});

test("rules group by bot, then every bot, with the loosest first and when each was used", () => {
  const rules = [
    { ...appRule("gmail", "send", "asks"), id: "everyone" },
    { ...siteRule("used", "jobs", "https://a.example", "submit"), usedAt: new Date(2026, 11, 21, 9).getTime() },
  ];
  const state = rules.reduce(
    (next, rule) => applyEvent(next, { ...saved(rule), seq: next.seq + 1, at: 1 }),
    applyEvent(emptyState(), {
      type: "bot.created",
      bot: { id: "jobs", color: "teal", blob: 0, job: "", task: "", apps: [], skills: [], createdAt: 0 },
      seq: 1,
      at: 0,
    }),
  );
  expect(ruleGroups(state).map(({ label, rules }) => [label, rules.map(({ id }) => id)])).toEqual([
    ["jobs", ["used"]],
    ["Every bot", ["everyone"]],
  ]);
  const now = new Date(2026, 11, 22, 2).getTime();
  expect(lastUsed(rules[1]!, now)).toBe("Last used yesterday");
  expect(lastUsed({ ...rules[1]!, usedAt: undefined }, now)).toBe("Not used yet");
});
