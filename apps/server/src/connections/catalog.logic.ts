import type { AccountHealthRecord, ConnectionAccount, ConnectionApp } from "@chitti/core/protocol";
import type { Connection, Integration } from "./executor.ts";
import { mergeHealth } from "./health.logic.ts";

export type Connect =
  | { kind: "google" }
  | { kind: "mcp"; slug: string; url: string }
  | { kind: "token"; slug: string; url: string; tokenPage: string; tokenHint: string };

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
      tokenHint: "Give it access to the repos bots should use.",
    },
  },
  mcp("vercel", "Vercel", "https://mcp.vercel.com", true),
  {
    key: "cf",
    name: "Cloudflare",
    match: /cloudflare/i,
    featured: true,
    connect: {
      kind: "token",
      slug: "cloudflare",
      url: "https://mcp.cloudflare.com/mcp",
      tokenPage: "https://dash.cloudflare.com/profile/api-tokens",
      tokenHint: "Give it Account Resources Read, plus anything bots should change. Leave IP filtering off.",
    },
  },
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

const catalogDomains = new Map(
  CATALOG.flatMap(({ key, connect }) =>
    connect.kind === "google" || key === "netlify"
      ? []
      : [[new URL(connect.url).hostname.split(".").slice(-2).join("."), key] as const],
  ),
);
catalogDomains.set("github.com", "github");
catalogDomains.set("gmail.com", "gmail");

export function serverKey(url: string): string | null {
  let host: string;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.hash) return null;
    host = parsed.hostname;
  } catch {
    return null;
  }
  const known = catalogDomains.get(host.split(".").slice(-2).join("."));
  if (known) return known;
  if (host === "netlify-mcp.netlify.app") return "netlify";
  if (host === "drive.google.com") return "drive";
  if (host === "calendar.google.com") return "cal";
  const site = (host.split(".").at(-2) ?? host).replace(/[^a-z0-9-]/g, "");
  return !site || CATALOG.some((app) => app.key === site || app.match.test(site)) || site === "executor"
    ? `mcp-${Bun.hash(host).toString(36)}`
    : site;
}

export function appKeyFor(integration: string): string {
  return CATALOG.find((app) => app.key === integration || app.match.test(integration))?.key ?? integration;
}

function matchesCatalog(integration: Integration, app: CatalogApp): boolean {
  if (integration.kind === "mcp" && integration.displayUrl) return serverKey(integration.displayUrl) === app.key;
  return app.key === integration.slug || app.match.test(integration.slug) || app.match.test(integration.name);
}

export function isCustomMcp(integration: Integration): boolean {
  return integration.kind === "mcp" && !CATALOG.some((app) => matchesCatalog(integration, app));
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

export function connectionAccount(
  app: Pick<ConnectionApp, "name" | "signIn">,
  connection: Connection,
  record?: AccountHealthRecord,
): ConnectionAccount {
  return {
    name: connection.name,
    identity: connection.identityLabel,
    signIn: app.signIn,
    ...mergeHealth(app.name, connection.lastHealth, record),
  };
}

export function appStatuses(
  integrations: Integration[],
  connections: Connection[],
  toolCounts: Record<string, number>,
  records: Record<string, AccountHealthRecord>,
  examples: Record<string, ConnectionApp["examples"]> = {},
): ConnectionApp[] {
  const status = (key: string, name: string, integration?: Integration, catalog?: CatalogApp): ConnectionApp => {
    const slug = integration?.slug ?? null;
    const connect = catalog?.connect;
    const usesToken = integration?.authMethods?.some((method) => method.kind === "apikey" || method.kind === "header");
    const signIn = (connect ? connect.kind === "token" : usesToken) ? "token" : "oauth";
    return {
      key,
      name,
      integration: slug,
      url: !catalog && integration?.kind === "mcp" ? (URL.parse(integration.displayUrl ?? "")?.hostname ?? null) : null,
      accounts: connections
        .filter((c) => c.owner === "org" && c.integration === slug)
        .map((c) => connectionAccount({ name, signIn }, c, records[`${key}/${c.name}`]))
        .sort((a, b) => a.name.localeCompare(b.name)),
      tools: slug ? (toolCounts[slug] ?? 0) : 0,
      examples: slug ? (examples[slug] ?? {}) : {},
      featured: catalog?.featured ?? true,
      signIn,
      tokenPage: connect?.kind === "token" ? connect.tokenPage : null,
      tokenHint: connect?.kind === "token" ? connect.tokenHint : null,
    };
  };
  const known = CATALOG.map((app) => {
    const integration = integrations.find((i) => matchesCatalog(i, app));
    return status(app.key, app.name, integration, app);
  });
  const extra = integrations
    .filter((i) => !known.some((k) => k.integration === i.slug))
    .map((i) => status(i.slug, i.name, i));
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
