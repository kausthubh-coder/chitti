import type { AppState, Bot, PluginId, RuleAction, ToolGroup } from "./protocol.ts";

export type ChittiPlugin = {
  id: PluginId;
  name: string;
  about: string;
  example: string;
  groups: Partial<Record<ToolGroup, string>>;
  defaults: Partial<Record<ToolGroup, RuleAction>>;
};

export const PLUGINS: ChittiPlugin[] = [
  {
    id: "handoff",
    name: "Handoffs",
    about: "Bots hand work to each other and send the answer back.",
    example: "jarvis asks school what's due this week",
    groups: { write: "Ask another bot" },
    defaults: { write: "allow" },
  },
  {
    id: "t3",
    name: "T3 Code",
    about: "Start, steer and read coding threads in T3 Code on the Mac.",
    example: "cto starts a thread in kriyan to fix the login bug",
    groups: { read: "Read threads", send: "Merge a pull request" },
    defaults: { read: "allow", send: "ask" },
  },
  {
    id: "cto",
    name: "CTO",
    about: "One bot takes requests from coding threads in T3 Code.",
    example: "a krida thread asks potibo to turn on row-level security in Supabase",
    groups: { write: "Take requests from coding threads" },
    defaults: { write: "allow" },
  },
  {
    id: "health",
    name: "Service health",
    about: "Check whether the services you listed in health.json respond.",
    example: "infra checks the API after a configuration change",
    groups: { read: "Check service health" },
    defaults: { read: "allow" },
  },
];

export const pluginApp = (id: PluginId) => `plugin.${id}`;

export const plugin = (id: string) => PLUGINS.find((p) => p.id === id);

export const chittiPluginOfApp = (app: string) =>
  app.startsWith("plugin.") ? plugin(app.slice("plugin.".length)) : undefined;

export const pluginOn = (state: Pick<AppState, "plugins">, id: PluginId) => state.plugins[id] === true;

export const botMayUsePlugin = (botApps: readonly string[], id: PluginId) => botApps.includes(pluginApp(id));

export const botCanUsePlugin = (state: Pick<AppState, "plugins">, bot: Pick<Bot, "apps">, id: PluginId) =>
  pluginOn(state, id) && botMayUsePlugin(bot.apps, id);

export function togglePluginApp(botApps: readonly string[], id: PluginId): string[] {
  const app = pluginApp(id);
  return botApps.includes(app) ? botApps.filter((a) => a !== app) : [...botApps, app];
}

export function pluginRuleFor(state: Pick<AppState, "rules">, id: PluginId, group: ToolGroup): RuleAction {
  return state.rules[`${pluginApp(id)}:${group}`] ?? plugin(id)?.defaults[group] ?? "ask";
}

export const pluginRuleGroups = (p: ChittiPlugin) => Object.keys(p.groups) as ToolGroup[];

export function ctoAvailability(state: Pick<AppState, "plugins" | "bots">) {
  if (!pluginOn(state, "cto")) return { bot: null, reason: "CTO plugin is off." } as const;
  const bot = Object.values(state.bots).find((s) => botMayUsePlugin(s.bot.apps, "cto"))?.bot;
  return bot ? { bot, reason: null } : ({ bot: null, reason: "No bot has the CTO app." } as const);
}

export const ctoBot = (state: Pick<AppState, "plugins" | "bots">) => ctoAvailability(state).bot;
