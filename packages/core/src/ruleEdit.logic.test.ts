import { expect, test } from "bun:test";
import { PHONE_PLUGINS, phoneApp } from "./phone.logic.ts";
import { PLUGINS, pluginApp } from "./plugins.logic.ts";
import type { Rule, RuleDraft } from "./protocol.ts";
import {
  kindChoices,
  lastUsed,
  movedTo,
  ruleGroups,
  rulesForApp,
  saysChoices,
  siteTyped,
  whereChoices,
  withOfferedSays,
  withoutRules,
} from "./ruleEdit.logic.ts";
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
  expect(labels("plugin.t3")).toEqual(["Read threads", "Message your threads or merge a pull request"]);
  expect(labels("gmail")).toEqual(["Read and search", "Draft, edit and label", "Send", "Delete"]);
});

test.each([
  [
    "gmail",
    "With no rule, bots can read, draft and edit on their own. They ask you before they send, and they never delete.",
  ],
  [
    "plugin.t3",
    "With no rule, bots can read threads on their own. They ask you before they message your threads or merge a pull request.",
  ],
  ["plugin.handoff", "With no rule, bots can ask another bot on their own."],
  ["phone.calendar", "With no rule, bots can read and make changes on their own. They ask you before they delete."],
  ["phone.contacts", "With no rule, bots can read on their own."],
])("what happens in %s without a rule is said in a sentence", (app, words) => {
  expect(withoutRules(app)).toBe(words);
});

test("every app has something bots do on their own, so its sentence is whole", () => {
  for (const app of [...PLUGINS.map(({ id }) => pluginApp(id)), ...PHONE_PLUGINS.map(({ id }) => phoneApp(id))])
    expect(withoutRules(app)).toMatch(/^With no rule, bots can [a-z]/);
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

test("moving a rule to another place keeps only what can happen there", () => {
  const draft = { says: "asks", botId: null, kinds: ["send", "submit"], where: { type: "anywhere" } } as const;
  const gmail = { type: "app", app: "gmail" } as const;
  expect(movedTo({ ...draft, kinds: [...draft.kinds] }, gmail)).toEqual({ ...draft, kinds: ["send"], where: gmail });
  expect(movedTo({ ...draft, kinds: ["submit"] }, gmail)).toEqual({ ...draft, kinds: ["read"], where: gmail });
});

test("a pasted address becomes its website", () => {
  expect(siteTyped(" https://www.LinkedIn.com/jobs/123?x=1 ")).toBe("linkedin.com");
  expect(siteTyped("greenhouse.io")).toBe("greenhouse.io");
  expect(siteTyped("")).toBe("");
});

test("an app's page shows its own rules and the ones for anywhere that reach it", () => {
  const rules = Object.fromEntries(
    [
      { ...appRule("gmail", "send", "asks"), id: "own" },
      { ...appRule("github", "send", "asks"), id: "other-app" },
      { ...siteRule("submits", "jobs", "https://a.example", "submit"), where: { type: "anywhere" as const } },
      { ...siteRule("sends", "jobs", "https://a.example", "send"), where: { type: "anywhere" as const } },
      { ...siteRule("deletes", "jobs", "https://a.example", "delete"), where: { type: "anywhere" as const } },
    ].map((rule) => [rule.id, rule]),
  );
  expect(rulesForApp({ rules }, "gmail").map(({ id }) => id)).toEqual(["sends", "own"]);
});

test("a rule only about merging can ask or say never, because a merge always asks", () => {
  const offered = (draft: RuleDraft) => saysChoices(draft).map(({ value }) => value);
  const t3 = { type: "app", app: pluginApp("t3") } as const;
  const merge: RuleDraft = { says: "does", botId: null, kinds: ["send"], where: t3, inRoutines: true };
  const both: RuleDraft = { ...merge, kinds: ["read", "send"] };
  const mail: RuleDraft = { ...merge, where: { type: "app", app: "gmail" } };
  expect(offered(merge)).toEqual(["asks", "never"]);
  expect(withOfferedSays(merge)).toEqual({ ...merge, says: "asks", inRoutines: undefined });
  for (const draft of [both, mail]) {
    expect(offered(draft)).toEqual(["does", "asks", "never"]);
    expect(withOfferedSays(draft)).toEqual(draft);
  }
});
