import { nameOf } from "./bots.logic.ts";
import { stampLabel } from "./chat.logic.ts";
import { accountRows } from "./connections.logic.ts";
import { siteOff } from "./logins.logic.ts";
import { PHONE_KIND_LABELS, PHONE_PLUGINS, phoneApp, phoneKinds, pluginOfApp } from "./phone.logic.ts";
import { chittiPluginOfApp, PLUGINS, pluginApp, pluginKinds, pluginOn } from "./plugins.logic.ts";
import type {
  AppState,
  ConnectionApp,
  ConnectionsView,
  Rule,
  RuleDraft,
  RuleKind,
  RuleSays,
  RuleWhere,
} from "./protocol.ts";
import {
  ACCOUNT_KIND_LABELS,
  ACCOUNT_KINDS,
  isWeb,
  loginAccessFor,
  ruleSentence,
  SAYS_CHOICES,
  saysFor,
  whereText,
} from "./rules.logic.ts";

const KIND_LABELS: Record<RuleKind, string> = {
  read: "Read",
  edit: "Make changes",
  send: "Send",
  post: "Post",
  submit: "Submit forms",
  delete: "Delete",
  use: "Use Mac apps",
  other: "Anything else",
};

export type RuleGroup = { botId: string | null; label: string; rules: Rule[] };

const ORDER: Record<RuleSays, number> = { does: 0, asks: 1, never: 2 };

export const sentenceIn = (state: AppState, rule: RuleDraft) => ruleSentence(rule, (id) => nameOf(state, id));

function sorted(rules: Rule[]) {
  return [...rules].sort((a, b) => ORDER[a.says] - ORDER[b.says] || b.savedAt - a.savedAt);
}

export function ruleGroups(state: AppState, botId?: string): RuleGroup[] {
  const rules = Object.values(state.rules);
  const bots = botId ? [botId] : Object.keys(state.bots);
  return [
    ...bots.map((id) => ({
      botId: id,
      label: nameOf(state, id),
      rules: sorted(rules.filter((rule) => rule.botId === id)),
    })),
    { botId: null, label: "Every bot", rules: sorted(rules.filter((rule) => rule.botId === null)) },
  ].filter((group) => group.rules.length > 0);
}

export function rulesOfBot(state: AppState, botId: string, logins: ConnectionsView["logins"]) {
  const groups = ruleGroups(state, botId);
  const own = groups.find((group) => group.botId)?.rules ?? [];
  const every = groups.find((group) => !group.botId)?.rules ?? [];
  const open = logins.filter(({ id, site }) => loginAccessFor(state, botId, id) === "allow" && !siteOff(state, site));
  return { own, every, logins: open, count: own.length + every.length + open.length };
}

export const draftOf = ({ id: _, savedAt: __, usedAt: ___, ...draft }: Rule): RuleDraft => draft;

export const rulesForApp = (state: Pick<AppState, "rules">, app: string, account?: string) =>
  sorted(
    Object.values(state.rules).filter(({ where, kinds, says }) => {
      if (where.type === "anywhere")
        return appKinds(app).some(
          ({ kind }) => kinds.includes(kind) && (says !== "does" || saysFor({ rules: {} }, app, kind) !== "never"),
        );
      return where.type === "app" && where.app === app && (!account || !where.account || where.account === account);
    }),
  );

export function lastUsed(rule: Rule, now: number): string {
  if (rule.says !== "does") return `Saved ${dayOf(rule.savedAt, now)}`;
  return rule.usedAt ? `Last used ${dayOf(rule.usedAt, now)}` : "Not used yet";
}

function dayOf(at: number, now: number): string {
  const { day } = stampLabel(at, now);
  return day === "Today" || day === "Yesterday" ? day.toLowerCase() : day;
}

function appKinds(app: string): { kind: RuleKind; label: string }[] {
  const phone = pluginOfApp(app);
  const plugin = chittiPluginOfApp(app);
  if (phone) return phoneKinds(phone).map((kind) => ({ kind, label: PHONE_KIND_LABELS[kind]! }));
  if (plugin) return pluginKinds(plugin).map((kind) => ({ kind, label: plugin.kinds[kind]! }));
  return ACCOUNT_KINDS.map((kind) => ({ kind, label: ACCOUNT_KIND_LABELS[kind] }));
}

export function kindChoices({ where, kinds }: RuleDraft): { kind: RuleKind; label: string }[] {
  const own = where.type === "app" ? appKinds(where.app) : [];
  const usual = (Object.keys(KIND_LABELS) as RuleKind[]).filter((kind) =>
    where.type === "anywhere" || where.type === "app" ? true : kind !== "read" && kind !== "edit",
  );
  const web = where.type === "domain" || (where.type === "site" && isWeb(where.site));
  const labelOf = (kind: RuleKind) => (kind === "use" && web ? "Download files" : KIND_LABELS[kind]);
  const offered = own.length ? own : usual.map((kind) => ({ kind, label: labelOf(kind) }));
  return [
    ...offered,
    ...kinds
      .filter((kind) => !offered.some((each) => each.kind === kind))
      .map((kind) => ({ kind, label: labelOf(kind) })),
  ];
}

export function movedTo(draft: RuleDraft, where: RuleWhere): RuleDraft {
  const offered = kindChoices({ ...draft, kinds: [], where }).map(({ kind }) => kind);
  const kept = draft.kinds.filter((kind) => offered.includes(kind));
  return { ...draft, where, kinds: kept.length ? kept : [offered[0]!] };
}

const onlyMerges = ({ where, kinds }: RuleDraft) =>
  where.type === "app" && where.app === pluginApp("t3") && kinds.length > 0 && kinds.every((kind) => kind === "send");

export const saysChoices = (draft: RuleDraft) =>
  onlyMerges(draft) ? SAYS_CHOICES.filter(({ value }) => value !== "does") : SAYS_CHOICES;

export const withOfferedSays = (draft: RuleDraft): RuleDraft =>
  draft.says === "does" && onlyMerges(draft) ? { ...draft, says: "asks", inRoutines: undefined } : draft;

export function siteTyped(text: string): string {
  const typed = text.trim().toLowerCase();
  const host = URL.parse(typed.includes("://") ? typed : `https://${typed}`)?.hostname ?? "";
  return host.replace(/^www\./, "");
}

export const whereKey = (where: RuleWhere) => JSON.stringify(where);

function placeChoice(where: RuleWhere) {
  const words = whereText(where);
  return { value: whereKey(where), label: words[0]!.toUpperCase() + words.slice(1), where };
}

export function whereChoices(where: RuleWhere): { value: string; label: string; where: RuleWhere }[] {
  const wider: RuleWhere[] = [where];
  const url = where.type === "site" ? URL.parse(where.site) : null;
  const host = where.type === "domain" ? where.domain : url?.protocol === "https:" ? url.hostname : null;
  if (host) {
    const plain = host.replace(/^www\./, "");
    const labels = plain.split(".");
    if (labels.length > 1) wider.push({ type: "domain", domain: plain });
    if (labels.length > 2 && labels.at(-2)!.length > 3)
      wider.push({ type: "domain", domain: labels.slice(-2).join(".") });
  }
  if (where.type === "app" && where.account) wider.push({ type: "app", app: where.app });
  wider.push({ type: "anywhere" });
  const seen = new Set<string>();
  return wider.map(placeChoice).filter(({ value }) => {
    if (seen.has(value)) return false;
    seen.add(value);
    return true;
  });
}

export function placeChoices(state: AppState, connected: ConnectionApp[], first: RuleWhere) {
  const accounts = accountRows(connected);
  const several = (app: string) => accounts.filter((row) => row.app.key === app).length > 1;
  const apps: RuleWhere[] = [
    ...accounts.flatMap(({ app, account }): RuleWhere[] => [
      { type: "app", app: app.key },
      ...(several(app.key) ? [{ type: "app" as const, app: app.key, account: account.name }] : []),
    ]),
    ...PLUGINS.filter(({ id }) => pluginOn(state, id)).map(({ id }) => ({ type: "app" as const, app: pluginApp(id) })),
    ...PHONE_PLUGINS.map(({ id }) => ({ type: "app" as const, app: phoneApp(id) })),
  ];
  const all = [...whereChoices(first), ...apps.map(placeChoice)];
  return all.filter(({ value }, at) => all.findIndex((other) => other.value === value) === at);
}

const ACCOUNT_VERBS: Partial<Record<RuleKind, string[]>> = {
  read: ["read"],
  edit: ["draft", "edit"],
  send: ["send"],
  delete: ["delete"],
};
const PHONE_VERBS: typeof ACCOUNT_VERBS = { ...ACCOUNT_VERBS, edit: ["make changes"] };

const listed = (words: string[], last: "and" | "or") =>
  words.length < 2 ? words.join() : `${words.slice(0, -1).join(", ")} ${last} ${words.at(-1)}`;

export function withoutRules(app: string): string {
  const verbs = pluginOfApp(app) ? PHONE_VERBS : ACCOUNT_VERBS;
  const plugin = chittiPluginOfApp(app);
  const that = (says: RuleSays) =>
    appKinds(app)
      .filter(({ kind }) => saysFor({ rules: {} }, app, kind) === says)
      .flatMap(({ kind, label }) => (plugin ? [label.toLowerCase()] : verbs[kind]!));
  const [does, asks, never] = [that("does"), that("asks"), that("never")];
  const others = [
    ...(asks.length ? [`ask you before they ${listed(asks, "or")}`] : []),
    ...(never.length ? [`never ${listed(never, "or")}`] : []),
  ].join(", and they ");
  return `With no rule, bots can ${listed(does, "and")} on their own.${others ? ` They ${others}.` : ""}`;
}

export function newRuleFor(app: string, botId: string | null): RuleDraft {
  const { kind } = appKinds(app).find(({ kind }) => kind === "send") ?? appKinds(app)[0]!;
  return { says: "asks", botId, kinds: [kind], where: { type: "app", app } };
}
