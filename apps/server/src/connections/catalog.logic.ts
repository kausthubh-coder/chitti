export type CatalogApp = { key: string; name: string; match: RegExp; how: "google" | "mcp" };

export const CATALOG: CatalogApp[] = [
  { key: "gmail", name: "Gmail", match: /gmail/i, how: "google" },
  { key: "drive", name: "Google Drive", match: /drive/i, how: "google" },
  { key: "cal", name: "Google Calendar", match: /calendar/i, how: "google" },
  { key: "github", name: "GitHub", match: /github/i, how: "mcp" },
  { key: "notion", name: "Notion", match: /notion/i, how: "mcp" },
  { key: "slack", name: "Slack", match: /slack/i, how: "mcp" },
  { key: "linear", name: "Linear", match: /linear/i, how: "mcp" },
  { key: "cf", name: "Cloudflare", match: /cloudflare/i, how: "mcp" },
];

export type AccountStatus = { name: string; identity: string | null; state: "connected" | "expired" };

export type AppStatus = {
  key: string;
  name: string;
  integration: string | null;
  accounts: AccountStatus[];
  tools: number;
  examples: Partial<Record<"read" | "write" | "send" | "delete", string[]>>;
  state: "connected" | "expired" | "not-connected";
};

export function appKeyFor(integration: string): string {
  return CATALOG.find((app) => app.match.test(integration))?.key ?? integration;
}

export type ToolAddress = { integration: string; app: string; account: string; method: string; path: string };

export function parseToolAddress(address: string): ToolAddress | null {
  const [root, integration, owner, account, ...method] = address.split(".");
  if (root !== "tools" || !integration || !owner || !account || !method.length) return null;
  return {
    integration,
    app: appKeyFor(integration),
    account,
    method: method.join("."),
    path: address.slice("tools.".length),
  };
}

export function canUse(botApps: readonly string[], app: string, account: string): boolean {
  return botApps.includes(app) || botApps.includes(`${app}/${account}`);
}

export const ACCOUNT_NAME = /^[a-z][a-z0-9-]{0,23}$/;

export function appStatuses(
  integrations: { slug: string; name: string }[],
  connections: { integration: string; name: string; identityLabel: string | null; expiresAt: number | null }[],
  toolCounts: Record<string, number>,
  now: number,
  examples: Record<string, AppStatus["examples"]> = {},
): AppStatus[] {
  const accountsOf = (slug: string): AccountStatus[] =>
    connections
      .filter((c) => c.integration === slug)
      .map((c) => ({
        name: c.name,
        identity: c.identityLabel,
        state: c.expiresAt && c.expiresAt < now ? ("expired" as const) : ("connected" as const),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  const status = (key: string, name: string, slug: string | null): AppStatus => {
    const accounts = slug ? accountsOf(slug) : [];
    return {
      key,
      name,
      integration: slug,
      accounts,
      tools: slug ? (toolCounts[slug] ?? 0) : 0,
      examples: slug ? (examples[slug] ?? {}) : {},
      state: !accounts.length ? "not-connected" : accounts.some((a) => a.state === "expired") ? "expired" : "connected",
    };
  };
  const known = CATALOG.map((app) => {
    const integration = integrations.find((i) => app.match.test(i.slug) || app.match.test(i.name)) ?? null;
    return status(app.key, app.name, integration?.slug ?? null);
  });
  const extra = integrations
    .filter((i) => !known.some((k) => k.integration === i.slug))
    .map((i) => status(i.slug, i.name, i.slug));
  return [...known, ...extra];
}

export function executorState(returned: string): string {
  try {
    const inner = JSON.parse(Buffer.from(returned, "base64url").toString("utf8")) as { state?: unknown };
    return typeof inner.state === "string" && inner.state ? inner.state : returned;
  } catch {
    return returned;
  }
}
