import { canUse } from "@chitti/core/access.logic";
import { appKeyOf, toolkitOf } from "@chitti/core/brands";
import { accountLabel } from "@chitti/core/connections.logic";
import { mcpIdOf } from "@chitti/core/mcp.logic";
import type { AccountHealthRecord, AppState, ConnectionAccount, ConnectionApp } from "@chitti/core/protocol";
import type { Connection } from "./accounts.ts";
import { mergeHealth } from "./health.logic.ts";

const APP_KEY = /^[a-z0-9_]{1,80}$/;
const SERVICE_TOOLKIT = /^(?:composio|codeinterpreter)/;
const TOOL_SLUG = /^[A-Z0-9_.]{2,200}$/;
export const ACCOUNT_ALIAS = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;
export const MCP_ACCOUNT = "main";

export function toolkitFor(app: string): string | null {
  const toolkit = toolkitOf(app);
  return APP_KEY.test(app) && !SERVICE_TOOLKIT.test(app) && appKeyOf(toolkit) === app ? toolkit : null;
}

export function usedToolkits(state: Pick<AppState, "accountHealth" | "bots">): string[] {
  const apps = [...Object.keys(state.accountHealth), ...Object.values(state.bots).flatMap(({ bot }) => bot.apps)].map(
    (path) => path.split("/")[0]!,
  );
  return [...new Set(apps)].flatMap((app) => toolkitFor(app) ?? []);
}

export function botConnections(listed: Connection[], grants: string[]): Connection[] {
  return listed.flatMap((entry) => {
    if (canUse(grants, appKeyOf(entry.integration), entry.name)) return [entry];
    if (entry.name === entry.id || !ACCOUNT_ALIAS.test(entry.name)) return [];
    return [{ ...entry, identityLabel: null }];
  });
}

export function toolkitTool(toolkit: string, slug: string): boolean {
  return TOOL_SLUG.test(slug) && slug.startsWith(`${toolkit.toUpperCase()}_`);
}

export type ToolAddress = { integration: string; app: string; account: string; method: string; path: string };

export function parseToolAddress(path: string): ToolAddress | null {
  const [app = "", account = "", ...rest] = path.split("/");
  const method = rest.join("/");
  if (mcpIdOf(app)) return account === MCP_ACCOUNT && method ? { app, account, method, integration: app, path } : null;
  const integration = toolkitFor(app);
  if (!integration || !account || !toolkitTool(integration, method)) return null;
  return { app, account, method, integration, path };
}

export function connectionAccount(
  appName: string,
  connection: Connection,
  label: string | null,
  record?: AccountHealthRecord,
): ConnectionAccount {
  return {
    name: connection.name,
    label,
    identity: connection.identityLabel,
    ...mergeHealth(appName, connection.lastHealth, record),
  };
}

export function appStatuses(
  connections: Connection[],
  state: Pick<AppState, "accountHealth" | "accountLabels">,
  directory: { nameOf: (app: string) => string; aboutOf: (app: string) => string | null },
): ConnectionApp[] {
  const keys = [...new Set(connections.map(({ integration }) => appKeyOf(integration)))];
  return keys
    .map((key) => ({
      key,
      name: directory.nameOf(key),
      about: directory.aboutOf(key),
      accounts: connections
        .filter(({ integration }) => appKeyOf(integration) === key)
        .map((c) =>
          connectionAccount(
            directory.nameOf(key),
            c,
            accountLabel(state, key, c.name),
            state.accountHealth[`${key}/${c.name}`],
          ),
        )
        .sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true })),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
