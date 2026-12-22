import type { EventBody, Rule, RuleDraft, RuleKind, RuleSays } from "./protocol.ts";

export const appDraft = (app: string, kind: RuleKind, says: RuleSays): RuleDraft => ({
  says,
  botId: null,
  kinds: [kind],
  where: { type: "app", app },
});

export const appRule = (app: string, kind: RuleKind, says: RuleSays): Rule => ({
  ...appDraft(app, kind, says),
  id: `${app}:${kind}`,
  savedAt: 1,
});

export const siteRule = (id: string, botId: string, site: string, kind: RuleKind): Rule => ({
  says: "does",
  botId,
  kinds: [kind],
  where: { type: "site", site },
  id,
  savedAt: 1,
});

export const saved = (rule: Rule): Extract<EventBody, { type: "rule.saved" }> => ({ type: "rule.saved", rule });
