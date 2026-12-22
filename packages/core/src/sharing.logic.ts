import { canUse, toggleAccount } from "./access.logic.ts";
import type { AccountRow } from "./connections.logic.ts";
import {
  botMayUsePhone,
  PHONE_GROUP_LABELS,
  phoneRuleFor,
  pluginGroups,
  pluginOfApp,
  togglePhoneApp,
} from "./phone.logic.ts";
import {
  botCanUsePlugin,
  chittiPluginOfApp,
  pluginRuleFor,
  pluginRuleGroups,
  togglePluginApp,
} from "./plugins.logic.ts";
import type { AppState, Bot, Command, ConnectionsView, RuleAction, ToolGroup } from "./protocol.ts";
import { GROUP_LABELS, ruleFor } from "./rules.logic.ts";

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
  const [app = "", account = ""] = item.split("/");
  const accounts = view?.apps.find(({ key }) => key === app)?.accounts.map(({ name }) => name) ?? [];
  return {
    may: (bot) => canUse(bot.apps, app, account),
    change: (bot) => setApps(bot.id, toggleAccount(bot.apps, app, account, [...new Set([...accounts, account])])),
  };
}

type SharedRule = { group: ToolGroup; label: string; current: RuleAction; fixed: boolean };

export function sharedRules(state: AppState, app: string): SharedRule[] {
  const phone = pluginOfApp(app);
  const plugin = chittiPluginOfApp(app);
  if (phone)
    return pluginGroups(phone).map((group) => ({
      group,
      label: PHONE_GROUP_LABELS[group],
      current: phoneRuleFor(state, phone.id, group),
      fixed: false,
    }));
  if (plugin)
    return pluginRuleGroups(plugin).map((group) => ({
      group,
      label: plugin.groups[group]!,
      current: pluginRuleFor(state, plugin.id, group),
      fixed: false,
    }));
  return (["read", "write", "send", "delete"] as const).map((group) => ({
    group,
    label: GROUP_LABELS[group],
    current: ruleFor(state, app, group),
    fixed: group === "send",
  }));
}
