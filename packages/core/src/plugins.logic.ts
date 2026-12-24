import type { AppState, Bot, PluginId, RuleKind, RuleSays } from "./protocol.ts";

export type ChittiPlugin = {
  id: PluginId;
  name: string;
  about: string;
  example: string;
  kinds: Partial<Record<RuleKind, string>>;
  defaults: Partial<Record<RuleKind, RuleSays>>;
};

export const PLUGINS: ChittiPlugin[] = [
  {
    id: "handoff",
    name: "Ask other bots",
    about: "Bots ask each other and share the answer.",
    example: "jarvis asks school what's due this week",
    kinds: { edit: "Ask another bot" },
    defaults: { edit: "does" },
  },
  {
    id: "t3",
    name: "T3 Code",
    about: "Start, read and message coding threads on the Mac and every computer linked in T3 Code.",
    example: "tell the login thread on my laptop to use option B",
    kinds: { read: "Read threads", send: "Message your threads or merge a pull request" },
    defaults: { read: "does", send: "asks" },
  },
  {
    id: "cto",
    name: "Coding requests",
    about: "Coding threads in T3 Code can ask this bot for help.",
    example: "a krida thread asks potibo to turn on row-level security in Supabase",
    kinds: { edit: "Take requests from coding threads" },
    defaults: { edit: "does" },
  },
  {
    id: "health",
    name: "Service health",
    about: "Check that your sites are up.",
    example: "infra checks the API after a configuration change",
    kinds: { read: "Check service health" },
    defaults: { read: "does" },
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

export const pluginKinds = (p: ChittiPlugin) => Object.keys(p.kinds) as RuleKind[];

export function ctoAvailability(state: Pick<AppState, "plugins" | "bots">) {
  if (!pluginOn(state, "cto")) return { bot: null, reason: "CTO plugin is off." } as const;
  const bot = Object.values(state.bots).find((s) => botMayUsePlugin(s.bot.apps, "cto"))?.bot;
  return bot ? { bot, reason: null } : ({ bot: null, reason: "No bot has the CTO app." } as const);
}

export const ctoBot = (state: Pick<AppState, "plugins" | "bots">) => ctoAvailability(state).bot;
