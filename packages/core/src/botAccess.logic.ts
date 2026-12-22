import { canUse } from "./access.logic.ts";
import { botName, nameOf } from "./bots.logic.ts";
import { codingAccessOf } from "./coding.logic.ts";
import { accountRows, accountTitle, HEALTH_LABEL } from "./connections.logic.ts";
import { matchesLogin, siteOff } from "./logins.logic.ts";
import { PHONE_GROUP_LABELS, PHONE_PLUGINS, phoneApp, phoneDevice, phoneRuleFor, pluginGroups } from "./phone.logic.ts";
import {
  botCanUsePlugin,
  chittiPluginOfApp,
  PLUGINS,
  pluginApp,
  pluginOn,
  pluginRuleFor,
  pluginRuleGroups,
} from "./plugins.logic.ts";
import {
  type AppState,
  type Bot,
  type Command,
  type ConnectionsView,
  type GrantAction,
  type RuleAction,
  ToolGroup,
} from "./protocol.ts";
import { GROUP_LABELS, loginRuleFor, ruleFor } from "./rules.logic.ts";
import { githubWebhookTarget, isWatch, readsAutomatically } from "./signals.logic.ts";

export const ruleLabel = { allow: "Allow", ask: "Ask", never: "Never" };
export type AccessRow = {
  key: string;
  title: string;
  subtitle: string;
  grant: string;
  restriction?: string;
  detail: string;
  rules: { label: string; action: RuleAction }[];
  change:
    | { kind: "app"; assigned: boolean; apps: string[]; impact: string }
    | { kind: "login"; id: string; current: RuleAction }
    | null;
};

export type AccessGroup = {
  title: "Accounts" | "Plugins" | "Logins" | "Phone";
  summary: string;
  note: string;
  rows: AccessRow[];
};

function changeApp(state: AppState, bot: Bot, key: string, impact: string, siblings?: string[]): AccessRow["change"] {
  const [app = "", name] = key.split("/");
  const assigned = name ? canUse(bot.apps, app, name) : bot.apps.includes(key);
  if (!assigned) return { kind: "app", assigned, apps: [...bot.apps, key], impact: "" };
  let apps = bot.apps.filter((a) => a !== key);
  if (siblings && apps.includes(app)) {
    apps = [...new Set([...apps.filter((a) => a !== app), ...siblings.filter((a) => a !== key)])];
    impact += " Other accounts stay assigned. New accounts will need access.";
  }
  const stopped: string[] = [];
  const hooks: string[] = [];
  for (const r of Object.values(state.routines)) {
    if (!r.enabled || r.botId !== bot.id) continue;
    if (
      isWatch(r.schedule) &&
      readsAutomatically(state, bot.apps, r.schedule) &&
      !readsAutomatically(state, apps, r.schedule)
    )
      stopped.push(r.title);
    const target =
      r.webhook &&
      r.webhook.provisioning !== true &&
      ruleFor(state, "github", "read") === "allow" &&
      githubWebhookTarget(r.webhook);
    if (target && canUse(bot.apps, "github", target.account) && !canUse(apps, "github", target.account))
      hooks.push(r.title);
  }
  if (stopped.length) impact += ` Chitti will stop watching for new events in ${stopped.join(", ")}.`;
  if (siblings) {
    const approvals = Object.values(state.cards).filter(
      ({ botId, status, card }) =>
        botId === bot.id &&
        status === "open" &&
        card.type === "approval" &&
        card.rows.some(([label, value]) => label === "Account" && (value === key || value.startsWith(`${key} (`))),
    );
    if (approvals.length)
      impact += ` This account has ${approvals.length} open approval${approvals.length === 1 ? "" : "s"}. Chitti checks access again before acting.`;
  }
  if (hooks.length) impact += ` GitHub events will no longer trigger ${hooks.join(", ")}. The hooks stay installed.`;
  return { kind: "app", assigned, apps, impact };
}

function accounts(state: AppState, bot: Bot, view: ConnectionsView): AccessRow[] {
  const rows: AccessRow[] = accountRows(view.apps).map((row) => {
    const { app, account } = row;
    const key = `${app.key}/${account.name}`;
    const broad = bot.apps.includes(app.key);
    return {
      key,
      title: accountTitle(row),
      subtitle: account.identity ?? account.name,
      grant: broad ? "All accounts" : bot.apps.includes(key) ? "Assigned" : "Unassigned",
      restriction: account.health !== "working" ? HEALTH_LABEL[account.health] : undefined,
      detail: [account.problem, broad ? "Includes future accounts for this app." : "Only this account."]
        .filter(Boolean)
        .join(" "),
      rules: ToolGroup.options.map((group) => ({
        label: GROUP_LABELS[group],
        action: ruleFor(state, app.key, group),
      })),
      change: changeApp(
        state,
        bot,
        key,
        `This blocks new requests through ${accountTitle(row)}. It won't undo actions already sent.`,
        app.accounts.map((a) => `${app.key}/${a.name}`),
      ),
    };
  });
  if (!view.accountsError) {
    for (const key of bot.apps) {
      if (
        key.startsWith("plugin.") ||
        key.startsWith("phone.") ||
        rows.some((row) => row.key === key || row.key.startsWith(`${key}/`))
      )
        continue;
      const app = view.apps.find((a) => a.key === key.split("/")[0]);
      rows.push({
        key,
        title: app && key === app.key ? app.name : key,
        subtitle: "",
        grant: "Assigned",
        restriction: "This account isn't connected",
        detail: "This entry doesn't control Chrome or existing sign-ins.",
        rules: [],
        change: changeApp(
          state,
          bot,
          key,
          "Removes this saved assignment, including access if the account connects later.",
        ),
      });
    }
  }
  if (view.kriyan)
    rows.push({
      key: "planner:kriyan",
      title: "Kriyan",
      subtitle: "Shared planner",
      grant: view.kriyan.connected ? "Connected" : "Needs sign-in",
      detail: "The planner has one connection for all bots. Manage it in Settings.",
      rules: [],
      change: null,
    });
  return rows;
}

export function pluginOptions(state: AppState, botId?: string) {
  const cto = Object.values(state.bots).find((s) => s.bot.id !== botId && s.bot.apps.includes(pluginApp("cto")));
  return PLUGINS.map((p) => {
    const key = pluginApp(p.id);
    const owner = p.id === "cto" && cto ? `${botName(cto.bot)} already does this. Take it away there first.` : null;
    const rules = pluginRuleGroups(p).map((group) => ({
      label: p.groups[group]!,
      action: pluginRuleFor(state, p.id, group),
    }));
    if (p.id === "t3")
      rules.unshift({
        label: "Start coding work",
        action: botId && codingAccessOf(state.bots[botId]?.bot).unasked ? "allow" : "ask",
      });
    return {
      plugin: p,
      key,
      owner,
      rules,
      restriction:
        owner ??
        (!pluginOn(state, p.id)
          ? "Off for all bots"
          : rules.every((rule) => rule.action === "never")
            ? "Blocked by shared rules"
            : undefined),
    };
  });
}

function plugins(state: AppState, bot: Bot): AccessRow[] {
  return pluginOptions(state, bot.id).map(({ plugin: p, key, owner, rules, restriction }) => {
    const assigned = bot.apps.includes(key);
    let impact = "New requests from coding threads will stop.";
    if (p.id === "health") impact = "The bot can no longer check service health. Its routines stay scheduled.";
    if (p.id === "t3") {
      const tracked = Object.values(state.t3Threads).filter(
        (t) =>
          t.botId === bot.id &&
          (t.waiting ||
            t.pr?.state === "open" ||
            ["preparing", "queued", "starting", "running", "waiting"].includes(t.status)),
      );
      impact = "The bot loses T3 tools. Existing threads keep running.";
      if (tracked.length)
        impact += ` Threads with pending work include ${tracked
          .slice(0, 3)
          .map((t) => t.title)
          .join(", ")}.`;
    }
    if (p.id === "handoff") {
      const pending = Object.values(state.handoffs).filter(
        (h) => h.from === bot.id && !h.messageOnly && !h.closed && h.answer === null,
      );
      impact = "The bot can still answer requests. Work it already sent will continue.";
      if (pending.length) impact += ` Waiting for ${pending.map((h) => nameOf(state, h.to)).join(", ")}.`;
    }
    return {
      key,
      title: p.name,
      subtitle: pluginOn(state, p.id) ? "On in Chitti" : "Off in Chitti",
      grant: assigned ? "Assigned" : "Unassigned",
      restriction,
      detail: p.about,
      rules,
      change: owner ? null : changeApp(state, bot, key, impact),
    };
  });
}

function phones(state: AppState, bot: Bot): AccessRow[] {
  const device = phoneDevice(state);
  return PHONE_PLUGINS.map((p) => {
    const key = phoneApp(p.id);
    const assigned = bot.apps.includes(key);
    const rules = pluginGroups(p).map((group) => ({
      label: PHONE_GROUP_LABELS[group],
      action: phoneRuleFor(state, p.id, group),
    }));
    return {
      key,
      title: p.name,
      subtitle: device?.name ?? "",
      grant: assigned ? "Assigned" : "Ask first",
      restriction: !device
        ? "No phone connected"
        : !device.plugins?.includes(p.id)
          ? "Off on phone"
          : rules.every((r) => r.action === "never")
            ? "Blocked by shared rules"
            : undefined,
      detail: p.about,
      rules,
      change: changeApp(state, bot, key, "This ends access to this tool. The bot can ask again."),
    };
  });
}

export function botAccess(state: AppState, bot: Bot, view: ConnectionsView | null, query = ""): AccessGroup[] {
  const accountList = view ? accounts(state, bot, view) : [];
  const pluginRows = plugins(state, bot);
  const phoneRows = phones(state, bot);
  const logins = view?.logins ?? [];
  const pendingLogins = new Set(
    Object.values(state.cards).flatMap(({ botId, status, card }) =>
      botId === bot.id && status === "open" && card.type === "login-permission" ? [card.itemId] : [],
    ),
  );
  const loginRows: AccessRow[] = logins
    .filter((l) => matchesLogin(l, query))
    .map((l) => {
      const current = loginRuleFor(state, bot.id, l.id);
      const off = siteOff(state, l.site);
      return {
        key: `login:${l.id}`,
        title: l.host,
        subtitle: l.account || l.title,
        grant: ruleLabel[current],
        restriction: off ? `Sign-in off for ${l.site}` : undefined,
        detail: `${l.title}. ${pendingLogins.has(l.id) ? "A sign-in request is open. Never will block it." : "Changing this rule can interrupt sign-in."} Existing Chrome sessions stay signed in.`,
        rules: [],
        change: { kind: "login", id: l.id, current },
      };
    });
  const assigned = (rows: AccessRow[]) => {
    const saved = rows.filter((r) => r.change?.kind === "app" && r.change.assigned);
    const limited = saved.filter((r) => r.restriction).length;
    return `${saved.length} assigned${limited ? ` · ${limited} restricted` : ""}`;
  };
  return [
    {
      title: "Accounts",
      summary: !view ? "Loading…" : view.accountsError ? "Unavailable" : assigned(accountList),
      note: view?.accountsError ?? "Account rules apply to every bot. Sending, paying and submitting require approval.",
      rows: accountList,
    },
    {
      title: "Plugins",
      summary: assigned(pluginRows),
      note: "Assignments take effect when the plugin is on for Chitti.",
      rows: pluginRows,
    },
    {
      title: "Logins",
      summary: !view
        ? "Loading…"
        : `${logins.filter((l) => loginRuleFor(state, bot.id, l.id) === "allow" && !siteOff(state, l.site)).length} allowed`,
      note: "Ask shows a card before sign-in. A site block takes priority over this bot's rule.",
      rows: loginRows,
    },
    {
      title: "Phone",
      summary: phoneDevice(state) ? assigned(phoneRows) : "No phone connected",
      note: "Unassigned tools ask first. Routines and handoffs need approval even for allowed actions.",
      rows: phoneRows,
    },
  ];
}

export type Grant = { key: string; what: string; where: string; remove: Command };

export function botGrants(state: AppState, bot: Bot, view: ConnectionsView | null): Grant[] {
  const logins: Grant[] = (view?.logins ?? [])
    .filter((login) => loginRuleFor(state, bot.id, login.id) === "allow" && !siteOff(state, login.site))
    .map((login) => ({
      key: `login:${login.id}`,
      what: `Sign in${login.account ? ` as ${login.account}` : ""}`,
      where: login.host,
      remove: { type: "rule.set", botId: bot.id, app: `login:${login.id}`, group: "read", action: "ask" },
    }));
  const saved: Grant[] = (state.bots[bot.id]?.grants ?? []).map((grant) => ({
    key: `grant:${grant.id}`,
    what: GRANT_ACTIONS[grant.action],
    where: grant.site,
    remove: { type: "grant.remove", botId: bot.id, grantId: grant.id },
  }));
  return [...saved, ...logins];
}

const GRANT_ACTIONS: Record<GrantAction, string> = {
  submit: "Submit forms",
  send: "Send messages",
  post: "Post",
  delete: "Delete",
  use: "Use this app",
  other: "Act without asking",
};

export function accessCommand(botId: string, row: AccessRow, action?: RuleAction): Command | null {
  const change = row.change;
  if (!change) return null;
  if (change.kind === "app") return { type: "bot.update", botId, patch: { apps: change.apps } };
  if (!action || action === change.current) return null;
  return { type: "rule.set", botId, app: `login:${change.id}`, group: "read", action };
}

export function hasAccess(state: AppState, bot: Bot, row: AccessRow): boolean {
  const plugin = chittiPluginOfApp(row.key);
  if (plugin) return botCanUsePlugin(state, bot, plugin.id);
  return row.change?.kind === "app" ? row.change.assigned : row.grant === "Connected";
}

export const brandOf = (key: string) => (key.startsWith("planner:") ? key.slice(8) : key.split("/")[0]!);
export const siteLetter = (host: string) => host.split(".").at(-2) ?? host;
