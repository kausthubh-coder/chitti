import { appName } from "./brands.ts";
import { isJobSite } from "./jobSites.logic.ts";
import { mcpIdOf } from "./mcp.logic.ts";
import { startedByHim } from "./origin.logic.ts";
import { pluginOfApp } from "./phone.logic.ts";
import { chittiPluginOfApp } from "./plugins.logic.ts";
import type {
  AppState,
  ChatItemOf,
  Command,
  LoginAccess,
  Rule,
  RuleDraft,
  RuleKind,
  RuleSays,
  RuleWhere,
  RunOrigin,
} from "./protocol.ts";

export type ActKind = RuleKind | "pay" | "merge";
export type Place = { site: string } | { app: string; account?: string };
export type Act = {
  botId: string;
  kinds: readonly (ActKind | "account")[];
  place: Place;
  origin: RunOrigin;
  jobAccounts?: boolean;
};
export type Judged = Readonly<Record<string, "yes" | "no" | "unsure">>;
export type Decision = { says: RuleSays; rule?: Rule; judge: Rule[]; hisRequestCounts?: true };

type Rules = Readonly<Record<string, Rule>>;
type OneAct = Omit<Act, "kinds"> & { kind: Act["kinds"][number] };

const STRICT: Record<RuleSays, number> = { does: 0, asks: 1, never: 2 };
const stricter = (a: RuleSays, b: RuleSays) => (STRICT[a] >= STRICT[b] ? a : b);

const isPhone = (place: Place) => "app" in place && place.app.startsWith("phone.");

function hostOf(site: string) {
  const url = URL.parse(site);
  return url?.protocol === "https:" ? url.hostname : null;
}

function covers(where: RuleWhere, place: Place): boolean {
  switch (where.type) {
    case "anywhere":
      return true;
    case "site":
      return "site" in place && place.site === where.site;
    case "domain": {
      const host = "site" in place ? hostOf(place.site) : null;
      return host !== null && (host === where.domain || host.endsWith(`.${where.domain}`));
    }
    case "app":
      return "app" in place && place.app === where.app && (!where.account || place.account === where.account);
  }
}

const matches = (rule: Rule, act: OneAct) =>
  (rule.botId === null || rule.botId === act.botId) &&
  (act.kind === "account"
    ? rule.says === "never" && rule.kinds.includes("submit")
    : rule.kinds.some((kind) => kind === act.kind)) &&
  covers(rule.where, act.place);

export const HIS_REQUEST_COVERS: readonly ActKind[] = ["send", "post", "submit", "edit", "other"];

function withoutARule({ kind, place, jobAccounts }: OneAct): RuleSays {
  if (kind === "account") return jobAccounts && "site" in place && isJobSite(place.site) ? "does" : "asks";
  if ("site" in place) return "asks";
  const phone = pluginOfApp(place.app);
  const plugin = chittiPluginOfApp(place.app);
  const own = kind === "pay" || kind === "merge" ? undefined : (phone ?? plugin)?.defaults?.[kind];
  if (own) return own;
  if (plugin) return "asks";
  if (mcpIdOf(place.app)) return kind === "read" ? "does" : "asks";
  if (kind === "read" || kind === "edit") return "does";
  return kind === "delete" && !phone ? "never" : "asks";
}

const runsAnyway = ({ kind, place, origin }: OneAct) =>
  startedByHim(origin) ||
  (kind === "account" && origin.type === "routine") ||
  ((kind === "read" || kind === "edit") && !isPhone(place));

function decideOne(rules: Rules, act: OneAct, judged: Judged): Decision {
  if (act.kind === "pay" || act.kind === "merge") return { says: "asks", judge: [] };
  const usual = withoutARule(act);
  const matching = Object.values(rules).filter(
    (rule) => matches(rule, act) && (usual !== "never" || rule.says === "never" || rule.where.type === "app"),
  );
  const countsHere = (rule: Rule) =>
    rule.says !== "does" || runsAnyway(act) || (rule.inRoutines === true && act.origin.type === "routine");
  const found = matching.filter(countsHere);
  const allowedElsewhere = matching.some((rule) => !countsHere(rule) && !rule.when);
  const base = (usual === "does" && !runsAnyway(act)) || (usual === "never" && allowedElsewhere) ? "asks" : usual;
  const verdict = (rule: Rule) => (rule.when ? judged[rule.id] : "yes");
  const sure = (says: RuleSays) => found.find((rule) => rule.says === says && verdict(rule) === "yes");
  const open = (says: RuleSays) => found.filter((rule) => rule.says === says && verdict(rule) === undefined);
  const unsure = found.some((rule) => rule.says !== "does" && ["unsure", undefined].includes(verdict(rule)));

  const never = sure("never");
  if (never) return { says: "never", rule: never, judge: [] };
  const asks = sure("asks");
  if (asks) return { says: "asks", rule: asks, judge: open("never") };
  const does = sure("does");
  const settled = does ? "does" : base;
  const says = unsure ? stricter(settled, "asks") : settled;
  return {
    says,
    ...(says === "asks" && !unsure && HIS_REQUEST_COVERS.some((kind) => kind === act.kind)
      ? { hisRequestCounts: true as const }
      : {}),
    ...(does && says === "does" && base !== "does" ? { rule: does } : {}),
    judge: [...open("never"), ...open("asks"), ...(settled === "does" ? [] : open("does"))],
  };
}

export function decide(rules: Rules, { kinds, ...act }: Act, judged: Judged = {}): Decision {
  const { origin } = act;
  const each = kinds.map((kind) => decideOne(rules, { ...act, kind }, judged));
  const says = each.map((one) => one.says).reduce(stricter);
  const rule = each.find((one) => one.says === says && one.rule)?.rule;
  const judge = [...new Set(each.flatMap((one) => one.judge))];
  const hisRequestCounts =
    origin.type === "chat" && says === "asks" && each.every((one) => one.says === "does" || one.hisRequestCounts);
  return { says, ...(rule ? { rule } : {}), judge, ...(hisRequestCounts ? { hisRequestCounts } : {}) };
}

export function saysFor(
  { rules }: Pick<AppState, "rules">,
  app: string,
  kind: RuleKind,
  botId = "",
  account?: string,
): RuleSays {
  return decide(rules, { botId, kinds: [kind], place: { app, account }, origin: { type: "chat" } }).says;
}

const scopeOf = ({ botId, kinds, where, when }: RuleDraft) =>
  JSON.stringify([
    botId,
    [...kinds].sort(),
    where.type,
    "site" in where ? where.site : "domain" in where ? where.domain : "app" in where ? [where.app, where.account] : "",
    when,
  ]);

export const sameScope = (a: RuleDraft, b: RuleDraft) => scopeOf(a) === scopeOf(b);

function whereWithin(inner: RuleWhere, outer: RuleWhere): boolean {
  if (outer.type === "anywhere") return true;
  if (inner.type === "site") return covers(outer, { site: inner.site });
  if (inner.type === "domain") return covers(outer, { site: `https://${inner.domain}` }) && outer.type === "domain";
  if (inner.type === "app")
    return outer.type === "app" && outer.app === inner.app && (!outer.account || outer.account === inner.account);
  return false;
}

export const within = (inner: RuleDraft, outer: RuleDraft) =>
  !outer.when &&
  (outer.botId === null || outer.botId === inner.botId) &&
  inner.kinds.every((kind) => outer.kinds.includes(kind)) &&
  whereWithin(inner.where, outer.where);

export function winsOver(rules: Rules, draft: RuleDraft): Rule | undefined {
  return Object.values(rules).find(
    (rule) => STRICT[rule.says] > STRICT[draft.says] && !sameScope(rule, draft) && within(draft, rule),
  );
}

export function replacedBy(rules: Rules, draft: RuleDraft, id?: string): Rule[] {
  return Object.values(rules).filter(
    (rule) =>
      rule.id === id || sameScope(rule, draft) || (STRICT[rule.says] < STRICT[draft.says] && within(rule, draft)),
  );
}

const SOMEWHERE_ELSE: Place[] = [
  { site: "https://somewhere-else.example" },
  { site: "example.other.app" },
  { app: "another-app", account: "one" },
  { app: "phone.calendar" },
  { app: "phone.messages" },
];

function placesOf({ where }: Rule): Place[] {
  switch (where.type) {
    case "anywhere":
      return SOMEWHERE_ELSE;
    case "site":
      return [{ site: where.site }];
    case "domain":
      return [{ site: `https://${where.domain}` }, { site: `https://sub.${where.domain}` }];
    case "app":
      return where.account
        ? [{ app: where.app, account: where.account }]
        : [{ app: where.app }, { app: where.app, account: "another" }];
  }
}

const ORIGINS: RunOrigin[] = [{ type: "chat" }, { type: "routine", routineId: "any" }];

export function loosens(before: Rules, after: Rules): boolean {
  const changed = [
    ...Object.values(before).filter((rule) => after[rule.id] !== rule),
    ...Object.values(after).filter((rule) => before[rule.id] !== rule),
  ];
  const all = [...Object.values(before), ...Object.values(after)];
  const places = all.flatMap(placesOf);
  const bots = new Set(["", ...all.flatMap((rule) => rule.botId ?? [])]);
  const kinds = new Set(changed.flatMap((rule) => rule.kinds));
  const words = new Set(changed.flatMap((rule) => rule.when ?? []));
  const answers = [...words].reduce<Record<string, "yes" | "no">[]>(
    (sets, when) =>
      sets.flatMap((set) => [
        { ...set, [when]: "yes" as const },
        { ...set, [when]: "no" as const },
      ]),
    [{}],
  );
  const judging = (rules: Rules, set: Record<string, "yes" | "no">, rest: "yes" | "no"): Judged =>
    Object.fromEntries(Object.values(rules).map((rule) => [rule.id, (rule.when && set[rule.when]) || rest]));
  return answers.some((set) =>
    (["yes", "no"] as const).some((rest) => {
      const was = judging(before, set, rest);
      const now = judging(after, set, rest);
      return [...bots].some((botId) =>
        [...kinds].some((kind) =>
          places.some((place) =>
            ORIGINS.some((origin) => {
              const act = { botId, kinds: [kind], place, origin };
              return STRICT[decide(after, act, now).says] < STRICT[decide(before, act, was).says];
            }),
          ),
        ),
      );
    }),
  );
}

export const canUndo = ({ rules }: Pick<AppState, "rules">, line: ChatItemOf<"note">): boolean =>
  !!line.rule && rules[line.rule.id]?.savedAt === line.at;

const CAN: Record<RuleKind, string> = {
  read: "read",
  edit: "make changes",
  send: "send",
  post: "post",
  submit: "submit forms",
  delete: "delete",
  use: "use it",
  other: "do other things",
};
const BEFORE: Record<RuleKind, string> = {
  read: "reading",
  edit: "making changes",
  send: "sending",
  post: "posting",
  submit: "submitting forms",
  delete: "deleting",
  use: "using it",
  other: "doing other things",
};

export const appLabel = (app: string) => pluginOfApp(app)?.name ?? chittiPluginOfApp(app)?.name ?? appName(app);

export const isWeb = (site: string) => /^https?:\/\//.test(site);

export function whereText(where: RuleWhere): string {
  switch (where.type) {
    case "anywhere":
      return "anywhere";
    case "site":
      return isWeb(where.site) ? `on ${new URL(where.site).host}` : `in ${where.site}`;
    case "domain":
      return `on any ${where.domain} page`;
    case "app":
      return `in ${appLabel(where.app)}${where.account ? ` (${where.account})` : ""}`;
  }
}

const listed = (words: string[]) =>
  words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} or ${words.at(-1)}`;

export function ruleSentence(rule: RuleDraft, nameOf: (botId: string) => string): string {
  const who = rule.botId ? nameOf(rule.botId) : "Every bot";
  const plugin = rule.where.type === "app" ? chittiPluginOfApp(rule.where.app) : undefined;
  const own = plugin && listed(rule.kinds.map((kind) => (plugin.kinds[kind] ?? CAN[kind]).toLowerCase()));
  const nobody = rule.botId ? `${who} can’t` : "No bot can";
  const where = whereText(rule.where);
  const download = rule.where.type === "domain" || (rule.where.type === "site" && isWeb(rule.where.site));
  const says = (words: Record<RuleKind, string>, use: string) =>
    listed(rule.kinds.map((kind) => (kind === "use" && download ? use : words[kind])));
  const when = rule.when ? `, if ${rule.when}` : "";
  if (own && rule.says === "asks") return `${who} asks before it can ${own}${when}`;
  if (own && rule.says === "never") return `${nobody} ${own}${when}`;
  if (rule.says === "asks") return `${who} asks before ${says(BEFORE, "downloading files")} ${where}${when}`;
  if (rule.says === "never") return `${nobody} ${says(CAN, "download files")} ${where}${when}`;
  return `${who} can ${own ?? `${says(CAN, "download files")} ${where}`} without asking${when}${rule.inRoutines ? ", also in its routines" : ""}`;
}

export const SAYS_CHOICES: { value: RuleSays; label: string }[] = [
  { value: "does", label: "Does it" },
  { value: "asks", label: "Asks you" },
  { value: "never", label: "Never" },
];

export const ACCOUNT_KINDS = ["read", "edit", "send", "delete"] as const satisfies RuleKind[];
export const ACCOUNT_KIND_LABELS: Record<(typeof ACCOUNT_KINDS)[number], string> = {
  read: "Read and search",
  edit: "Draft, edit and label",
  send: "Send",
  delete: "Delete",
};

export function appRuleCommand(rules: Rules, app: string, kind: RuleKind, says: RuleSays): Command | null {
  const draft: RuleDraft = { says, botId: null, kinds: [kind], where: { type: "app", app } };
  const saved = Object.values(rules).find((rule) => sameScope(rule, draft));
  const base = withoutARule({ botId: "", kind, place: { app }, origin: { type: "chat" } });
  if (says === base) return saved ? { type: "rule.remove", ruleId: saved.id } : null;
  return { type: "rule.save", draft, ...(saved ? { id: saved.id } : {}) };
}

export const loginKey = (botId: string, login: string) => `${botId}:${login}`;

export const loginAccessFor = (state: Pick<AppState, "loginAccess">, botId: string, login: string): LoginAccess =>
  state.loginAccess[loginKey(botId, login)] ?? "ask";
