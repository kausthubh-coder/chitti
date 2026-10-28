import type { AppState, PluginId, RuleAction, ToolGroup } from "./protocol.ts";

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
    groups: { read: "Read threads", write: "Start and message threads", send: "Merge a pull request" },
    defaults: { read: "allow", write: "allow", send: "ask" },
  },
];

export const pluginApp = (id: PluginId) => `plugin.${id}`;

export const plugin = (id: string) => PLUGINS.find((p) => p.id === id);

export const chittiPluginOfApp = (app: string) =>
  app.startsWith("plugin.") ? plugin(app.slice("plugin.".length)) : undefined;

export const pluginOn = (state: Pick<AppState, "plugins">, id: PluginId) => state.plugins[id] === true;

export const botMayUsePlugin = (botApps: readonly string[], id: PluginId) => botApps.includes(pluginApp(id));

export function togglePluginApp(botApps: readonly string[], id: PluginId): string[] {
  const app = pluginApp(id);
  return botApps.includes(app) ? botApps.filter((a) => a !== app) : [...botApps, app];
}

export function pluginRuleFor(state: Pick<AppState, "rules">, id: PluginId, group: ToolGroup): RuleAction {
  return state.rules[`${pluginApp(id)}:${group}`] ?? plugin(id)?.defaults[group] ?? "ask";
}

export const pluginRuleGroups = (p: ChittiPlugin) => Object.keys(p.groups) as ToolGroup[];
