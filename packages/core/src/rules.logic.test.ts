import { expect, test } from "bun:test";
import type { Rule, RuleDraft, RuleSays, RunOrigin } from "./protocol.ts";
import { type ActKind, appRuleCommand, decide, loosens, type Place, ruleSentence, winsOver } from "./rules.logic.ts";

const chat: RunOrigin = { type: "chat" };
const routine: RunOrigin = { type: "routine", routineId: "sweep" };
const signal: RunOrigin = { type: "signal", kind: "gmail", signalId: "mail" };
const handoff: RunOrigin = { type: "handoff", fromBotId: "school" };
const linkedin: Place = { site: "https://www.linkedin.com" };

let count = 0;
const rule = (says: RuleSays, more: Partial<RuleDraft> = {}): Rule => ({
  says,
  botId: "jobs",
  kinds: ["submit"],
  where: { type: "anywhere" },
  ...more,
  id: `rule-${++count}`,
  savedAt: 1,
});
const all = (...rules: Rule[]) => Object.fromEntries(rules.map((each) => [each.id, each]));
const ask = (
  rules: Rule[],
  kind: ActKind = "submit",
  place: Place = linkedin,
  origin: RunOrigin = chat,
  botId = "jobs",
  judged = {},
) =>
  decide(all(...rules), { botId, kinds: [kind], place, origin }, judged).says;

test("a rule covers its own bot, kind and place, and nothing else", () => {
  const site = rule("does", { where: { type: "domain", domain: "linkedin.com" } });
  expect(ask([site])).toBe("does");
  expect(ask([site], "submit", { site: "https://linkedin.com" })).toBe("does");
  expect(ask([site], "submit", { site: "https://notlinkedin.com" })).toBe("asks");
  expect(ask([site], "submit", { site: "https://linkedin.com.evil.example" })).toBe("asks");
  expect(ask([site], "submit", { site: "http://www.linkedin.com" })).toBe("asks");
  expect(ask([site], "post")).toBe("asks");
  expect(ask([site], "submit", linkedin, chat, "inbox")).toBe("asks");
  expect(ask([{ ...site, botId: null }], "submit", linkedin, chat, "inbox")).toBe("does");
});

test("payments and merges ask whatever he saved, and Never still wins over a payment on the same tool", () => {
  const kinds = ["read", "edit", "send", "post", "submit", "delete", "use", "other"] as const;
  const everything = rule("does", { botId: null, kinds: [...kinds], inRoutines: true });
  for (const kind of ["pay", "merge"] as const)
    for (const origin of [chat, routine, signal]) expect(ask([everything], kind, linkedin, origin)).toBe("asks");
  const place = { app: "stripe", account: "main" };
  const never = rule("never", { kinds: ["send"], where: { type: "app", app: "stripe" } });
  expect(decide(all(never), { botId: "jobs", kinds: ["pay", "send"], place, origin: chat }).says).toBe("never");
});

test("the strictest matching rule wins: Never, then Asks, then Does", () => {
  const does = rule("does");
  const asks = rule("asks", { where: { type: "domain", domain: "linkedin.com" } });
  const never = rule("never", { botId: null });
  expect(ask([does])).toBe("does");
  expect(ask([does, asks])).toBe("asks");
  expect(ask([does, asks, never])).toBe("never");
});

test("a Does rule counts in his own chat, in routines only when it says so, and never when an email or bot started it", () => {
  const plain = rule("does");
  const also = rule("does", { inRoutines: true });
  expect([chat, routine, signal, handoff].map((origin) => ask([plain], "submit", linkedin, origin))).toEqual([
    "does",
    "asks",
    "asks",
    "asks",
  ]);
  expect([chat, routine, signal, handoff].map((origin) => ask([also], "submit", linkedin, origin))).toEqual([
    "does",
    "does",
    "asks",
    "asks",
  ]);
  expect(ask([rule("never")], "submit", linkedin, signal)).toBe("never");
});

test("a condition has to be judged yes to loosen, and anything but a clear no tightens", () => {
  const does = rule("does", { when: "it's a job application" });
  const never = rule("never", { when: "it's for a bank" });
  const judged = (id: string, answer?: "yes" | "no" | "unsure") => (answer ? { [id]: answer } : {});
  expect(
    [undefined, "yes", "no", "unsure"].map((answer) =>
      ask([does], "submit", linkedin, chat, "jobs", judged(does.id, answer as "yes")),
    ),
  ).toEqual(["asks", "does", "asks", "asks"]);
  const plain = rule("does");
  expect(
    [undefined, "yes", "no", "unsure"].map((answer) =>
      ask([plain, never], "submit", linkedin, chat, "jobs", judged(never.id, answer as "yes")),
    ),
  ).toEqual(["asks", "never", "does", "asks"]);
});

test("his own request can count only where nothing but the usual answer asks", () => {
  const counts = (rules: Rule[], kinds: ActKind[], origin: RunOrigin = chat) =>
    decide(all(...rules), { botId: "jobs", kinds, place: linkedin, origin }).hisRequestCounts ?? false;
  expect(counts([], ["send"])).toBe(true);
  expect(counts([], ["submit"])).toBe(true);
  for (const kind of ["pay", "merge", "delete", "use"] as const) expect(counts([], [kind])).toBe(false);
  expect(counts([], ["delete", "send"])).toBe(false);
  expect(counts([rule("asks", { kinds: ["send"] })], ["send"])).toBe(false);
  expect(counts([rule("never", { kinds: ["send"] })], ["send"])).toBe(false);
  expect(counts([rule("asks", { kinds: ["send"], when: "it goes to my professor" })], ["send"])).toBe(false);
  for (const origin of [routine, signal, handoff, { type: "card", cardId: "c" } as const])
    expect(counts([], ["send"], origin)).toBe(false);
});

const nameOf = (id: string) => id;
test.each([
  [
    { says: "does", botId: "jobs", kinds: ["submit"], where: { type: "domain", domain: "linkedin.com" } },
    "jobs can submit forms on any linkedin.com page without asking",
  ],
  [
    {
      says: "does",
      botId: "career-ops",
      kinds: ["submit"],
      where: { type: "anywhere" },
      when: "it's a job application",
      inRoutines: true,
    },
    "career-ops can submit forms anywhere without asking, if it's a job application, also in its routines",
  ],
  [
    { says: "asks", botId: null, kinds: ["send"], where: { type: "app", app: "gmail", account: "school" } },
    "Every bot asks before sending in Gmail (school)",
  ],
  [
    { says: "never", botId: null, kinds: ["delete", "send"], where: { type: "app", app: "gmail" } },
    "No bot can delete or send in Gmail",
  ],
  [
    { says: "never", botId: "school", kinds: ["read"], where: { type: "app", app: "plugin.t3" } },
    "school can’t read threads",
  ],
  [
    { says: "asks", botId: null, kinds: ["edit"], where: { type: "app", app: "plugin.handoff" } },
    "Every bot asks before it can ask another bot",
  ],
] satisfies [RuleDraft, string][])("%# a rule reads as one plain sentence", (draft, sentence) => {
  expect(ruleSentence(draft, nameOf)).toBe(sentence);
});

test("loosening is anything that lets some action through more easily, whatever words the rule uses", () => {
  const does = rule("does");
  const asks = rule("asks");
  const never = rule("never");
  const change = (before: Rule[], after: Rule[]) => loosens(all(...before), all(...after));
  expect(change([], [does])).toBe(true);
  expect(change([does], [])).toBe(false);
  expect(change([asks], [])).toBe(false);
  expect(change([never], [])).toBe(true);
  expect(change([never], [{ ...never, says: "asks" }])).toBe(true);
  expect(change([does], [{ ...does, says: "asks" }])).toBe(false);
  expect(change([does], [{ ...does, inRoutines: true }])).toBe(true);
  expect(change([does], [{ ...does, botId: null }])).toBe(true);
  expect(change([does], [{ ...does, when: "it's a job application" }])).toBe(false);
  expect(change([{ ...does, when: "it's a job application" }], [does])).toBe(true);
  expect(change([does, asks], [does])).toBe(true);
  expect(change([does], [does, never])).toBe(false);
});

test("a rule that a stricter one covers says so instead of doing nothing", () => {
  const never = rule("never", { botId: null });
  expect(winsOver(all(never), rule("does"))?.id).toBe(never.id);
  expect(winsOver(all(rule("asks", { botId: "inbox" })), rule("does"))).toBeUndefined();
});

test("putting an app's setting back to normal removes the rule instead of saving one", () => {
  const saved: Rule = { ...rule("asks"), botId: null, kinds: ["edit"], where: { type: "app", app: "gmail" } };
  expect(appRuleCommand(all(saved), "gmail", "edit", "does")).toEqual({ type: "rule.remove", ruleId: saved.id });
  expect(appRuleCommand({}, "gmail", "edit", "does")).toBeNull();
  expect(appRuleCommand({}, "gmail", "delete", "asks")).toEqual({
    type: "rule.save",
    draft: { says: "asks", botId: null, kinds: ["delete"], where: { type: "app", app: "gmail" } },
  });
});
