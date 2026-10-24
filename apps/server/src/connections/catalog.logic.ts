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

export type AppStatus = {
  key: string;
  name: string;
  integration: string | null;
  identity: string | null;
  tools: number;
  examples: Partial<Record<"read" | "write" | "send" | "delete", string[]>>;
  state: "connected" | "expired" | "not-connected";
};

export function appStatuses(
  integrations: { slug: string; name: string }[],
  connections: { integration: string; identityLabel: string | null; expiresAt: number | null }[],
  toolCounts: Record<string, number>,
  now: number,
  examples: Record<string, AppStatus["examples"]> = {},
): AppStatus[] {
  const known = CATALOG.map((app) => {
    const integration = integrations.find((i) => app.match.test(i.slug) || app.match.test(i.name)) ?? null;
    const connection = integration ? connections.find((c) => c.integration === integration.slug) : undefined;
    const expired = Boolean(connection?.expiresAt && connection.expiresAt < now);
    return {
      key: app.key,
      name: app.name,
      integration: integration?.slug ?? null,
      identity: connection?.identityLabel ?? null,
      tools: integration ? (toolCounts[integration.slug] ?? 0) : 0,
      examples: integration ? (examples[integration.slug] ?? {}) : {},
      state: !connection ? ("not-connected" as const) : expired ? ("expired" as const) : ("connected" as const),
    };
  });
  const extra = integrations
    .filter((i) => !known.some((k) => k.integration === i.slug))
    .map((i) => {
      const connection = connections.find((c) => c.integration === i.slug);
      return {
        key: i.slug,
        name: i.name,
        integration: i.slug,
        identity: connection?.identityLabel ?? null,
        tools: toolCounts[i.slug] ?? 0,
        examples: examples[i.slug] ?? {},
        state: connection ? ("connected" as const) : ("not-connected" as const),
      };
    });
  return [...known, ...extra];
}
