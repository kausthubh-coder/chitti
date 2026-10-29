export type Connect =
  | { kind: "google" }
  | { kind: "mcp"; slug: string; url: string }
  | { kind: "token"; slug: string; url: string; tokenPage: string };

export type CatalogApp = { key: string; name: string; match: RegExp; featured: boolean; connect: Connect };

const mcp = (key: string, name: string, url: string, featured = false, slug = key): CatalogApp => ({
  key,
  name,
  match: new RegExp(`\\b${slug}\\b`, "i"),
  featured,
  connect: { kind: "mcp", slug, url },
});

export const CATALOG: CatalogApp[] = [
  { key: "gmail", name: "Gmail", match: /gmail/i, featured: true, connect: { kind: "google" } },
  { key: "drive", name: "Google Drive", match: /drive/i, featured: true, connect: { kind: "google" } },
  { key: "cal", name: "Google Calendar", match: /calendar/i, featured: true, connect: { kind: "google" } },
  {
    key: "github",
    name: "GitHub",
    match: /github/i,
    featured: true,
    connect: {
      kind: "token",
      slug: "github",
      url: "https://api.githubcopilot.com/mcp/",
      tokenPage: "https://github.com/settings/personal-access-tokens/new",
    },
  },
  mcp("vercel", "Vercel", "https://mcp.vercel.com", true),
  mcp("cf", "Cloudflare", "https://mcp.cloudflare.com/mcp", true, "cloudflare"),
  mcp("stripe", "Stripe", "https://mcp.stripe.com", true),
  mcp("posthog", "PostHog", "https://mcp.posthog.com/mcp", true),
  mcp("convex", "Convex", "https://mcp.convex.dev/mcp", true),
  mcp("clerk", "Clerk", "https://mcp.clerk.com/mcp", true),
  mcp("notion", "Notion", "https://mcp.notion.com/mcp", true),
  mcp("linear", "Linear", "https://mcp.linear.app/mcp", true),
  mcp("supabase", "Supabase", "https://mcp.supabase.com/mcp", true),
  mcp("sentry", "Sentry", "https://mcp.sentry.dev/mcp", true),
  mcp("neon", "Neon", "https://mcp.neon.tech/mcp"),
  mcp("netlify", "Netlify", "https://netlify-mcp.netlify.app/mcp"),
  mcp("railway", "Railway", "https://mcp.railway.com"),
  mcp("prisma", "Prisma", "https://mcp.prisma.io/mcp"),
  mcp("resend", "Resend", "https://mcp.resend.com/mcp"),
  mcp("figma", "Figma", "https://mcp.figma.com/mcp"),
  mcp("canva", "Canva", "https://mcp.canva.com/mcp"),
  mcp("webflow", "Webflow", "https://mcp.webflow.com/mcp"),
  mcp("wix", "Wix", "https://mcp.wix.com/mcp"),
  mcp("airtable", "Airtable", "https://mcp.airtable.com/mcp"),
  mcp("dropbox", "Dropbox", "https://mcp.dropbox.com/mcp"),
  mcp("todoist", "Todoist", "https://ai.todoist.net/mcp"),
  mcp("monday", "monday.com", "https://mcp.monday.com/mcp"),
  mcp("granola", "Granola", "https://mcp.granola.ai/mcp"),
  mcp("attio", "Attio", "https://mcp.attio.com/mcp"),
  mcp("intercom", "Intercom", "https://mcp.intercom.com/mcp"),
  mcp("zapier", "Zapier", "https://mcp.zapier.com/api/mcp/mcp"),
  mcp("huggingface", "Hugging Face", "https://huggingface.co/mcp"),
  mcp("exa", "Exa", "https://mcp.exa.ai/mcp"),
  mcp("context7", "Context7", "https://mcp.context7.com/mcp"),
  mcp("amplitude", "Amplitude", "https://mcp.amplitude.com/mcp"),
  mcp("honeycomb", "Honeycomb", "https://mcp.honeycomb.io/mcp"),
  mcp("gamma", "Gamma", "https://mcp.gamma.app/mcp"),
];

export function serverKey(url: string): string | null {
  let host: string;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return null;
    host = parsed.hostname;
  } catch {
    return null;
  }
  const site = host
    .split(".")
    .at(-2)
    ?.replace(/[^a-z0-9-]/g, "");
  if (!site) return null;
  return CATALOG.find((app) => app.key === site || app.match.test(site))?.key ?? site;
}

export type AccountStatus = { name: string; identity: string | null; state: "connected" | "expired" };

export type AppStatus = {
  key: string;
  name: string;
  integration: string | null;
  accounts: AccountStatus[];
  tools: number;
  examples: Partial<Record<"read" | "write" | "send" | "delete", string[]>>;
  state: "connected" | "expired" | "not-connected";
  featured: boolean;
  signIn: "oauth" | "token";
  tokenPage: string | null;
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

export const ACCOUNT_NAME = /^[a-z][a-z0-9-]{0,23}$/;

export function appStatuses(
  integrations: { slug: string; name: string }[],
  connections: {
    integration: string;
    name: string;
    identityLabel: string | null;
    lastHealth: { status: string } | null;
  }[],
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
        state: c.lastHealth?.status === "expired" ? ("expired" as const) : ("connected" as const),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  const status = (key: string, name: string, slug: string | null): AppStatus => {
    const accounts = slug ? accountsOf(slug) : [];
    const connect = CATALOG.find((app) => app.key === key)?.connect;
    return {
      key,
      name,
      integration: slug,
      accounts,
      tools: slug ? (toolCounts[slug] ?? 0) : 0,
      examples: slug ? (examples[slug] ?? {}) : {},
      state: !accounts.length ? "not-connected" : accounts.some((a) => a.state === "expired") ? "expired" : "connected",
      featured: CATALOG.find((app) => app.key === key)?.featured ?? true,
      signIn: connect?.kind === "token" ? "token" : "oauth",
      tokenPage: connect?.kind === "token" ? connect.tokenPage : null,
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
