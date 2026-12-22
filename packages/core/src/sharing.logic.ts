import { canUse, toggleAccount } from "./access.logic.ts";
import type { AccountRow } from "./connections.logic.ts";
import { mcpIdOf, toggleMcp } from "./mcp.logic.ts";
import { botMayUsePhone, PHONE_KIND_LABELS, phoneKinds, pluginOfApp, togglePhoneApp } from "./phone.logic.ts";
import { botCanUsePlugin, chittiPluginOfApp, pluginKinds, togglePluginApp } from "./plugins.logic.ts";
import type { AppState, Bot, Command, ConnectionsView, RuleKind, RuleSays } from "./protocol.ts";
import { ACCOUNT_KIND_LABELS, ACCOUNT_KINDS, saysFor } from "./rules.logic.ts";

export const itemOf = ({ app, account }: AccountRow) => `${app.key}/${account.name}`;

type Use = { may: (bot: Bot) => boolean; change: (bot: Bot, on: boolean) => Command };

const setApps = (botId: string, apps: string[]): Command => ({ type: "bot.update", botId, patch: { apps } });

export function accessTo(state: AppState, view: ConnectionsView | null, item: string): Use {
  const plugin = chittiPluginOfApp(item);
  if (plugin)
    return {
      may: (bot) => botCanUsePlugin(state, bot, plugin.id),
      change: (bot, on) =>
        on
          ? { type: "plugin.give", plugin: plugin.id, botId: bot.id }
          : setApps(bot.id, togglePluginApp(bot.apps, plugin.id)),
    };
  const phone = pluginOfApp(item);
  if (phone)
    return {
      may: (bot) => botMayUsePhone(bot.apps, phone.id),
      change: (bot) => setApps(bot.id, togglePhoneApp(bot.apps, phone.id)),
    };
  const mcp = mcpIdOf(item);
  if (mcp)
    return {
      may: (bot) => bot.apps.includes(item),
      change: (bot) => setApps(bot.id, toggleMcp(bot.apps, mcp)),
    };
  const [app = "", account = ""] = item.split("/");
  const accounts = view?.apps.find(({ key }) => key === app)?.accounts.map(({ name }) => name) ?? [];
  return {
    may: (bot) => canUse(bot.apps, app, account),
    change: (bot) => setApps(bot.id, toggleAccount(bot.apps, app, account, [...new Set([...accounts, account])])),
  };
}

type SharedRule = { kind: RuleKind; label: string; current: RuleSays; fixed: boolean };

export function sharedRules(state: AppState, app: string): SharedRule[] {
  const phone = pluginOfApp(app);
  const plugin = chittiPluginOfApp(app);
  const labels: [RuleKind, string][] = phone
    ? phoneKinds(phone).map((kind) => [kind, PHONE_KIND_LABELS[kind]!])
    : plugin
      ? pluginKinds(plugin).map((kind) => [kind, plugin.kinds[kind]!])
      : ACCOUNT_KINDS.map((kind) => [kind, ACCOUNT_KIND_LABELS[kind]]);
  return labels.map(([kind, label]) => ({
    kind,
    label,
    current: saysFor(state, app, kind),
    fixed: kind === "send" && !phone && !plugin,
  }));
}
