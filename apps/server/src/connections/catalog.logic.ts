import { canUse } from "@chitti/core/access.logic";
import type { AccountHealthRecord, ConnectionAccount, ConnectionApp } from "@chitti/core/protocol";
import type { Connection } from "./accounts.ts";
import { mergeHealth } from "./health.logic.ts";

type CatalogApp = { key: string; name: string; toolkit: string; featured: boolean };

export const CATALOG: CatalogApp[] = [
  { key: "gmail", name: "Gmail", toolkit: "gmail", featured: true },
  { key: "drive", name: "Google Drive", toolkit: "googledrive", featured: true },
  { key: "cal", name: "Google Calendar", toolkit: "googlecalendar", featured: true },
  { key: "github", name: "GitHub", toolkit: "github", featured: true },
  { key: "vercel", name: "Vercel", toolkit: "vercel", featured: true },
  { key: "cf", name: "Cloudflare", toolkit: "cloudflare", featured: true },
  { key: "stripe", name: "Stripe", toolkit: "stripe", featured: true },
  { key: "posthog", name: "PostHog", toolkit: "posthog", featured: true },
  { key: "convex", name: "Convex", toolkit: "convex", featured: true },
  { key: "notion", name: "Notion", toolkit: "notion", featured: true },
  { key: "linear", name: "Linear", toolkit: "linear", featured: true },
  { key: "supabase", name: "Supabase", toolkit: "supabase", featured: true },
  { key: "sentry", name: "Sentry", toolkit: "sentry", featured: true },
  { key: "neon", name: "Neon", toolkit: "neon", featured: false },
  { key: "netlify", name: "Netlify", toolkit: "netlify", featured: false },
  { key: "railway", name: "Railway", toolkit: "railway", featured: false },
  { key: "prisma", name: "Prisma", toolkit: "prisma", featured: false },
  { key: "resend", name: "Resend", toolkit: "resend", featured: false },
  { key: "figma", name: "Figma", toolkit: "figma", featured: false },
  { key: "canva", name: "Canva", toolkit: "canva", featured: false },
  { key: "webflow", name: "Webflow", toolkit: "webflow", featured: false },
  { key: "wix", name: "Wix", toolkit: "wix", featured: false },
  { key: "airtable", name: "Airtable", toolkit: "airtable", featured: false },
  { key: "dropbox", name: "Dropbox", toolkit: "dropbox", featured: false },
  { key: "todoist", name: "Todoist", toolkit: "todoist", featured: false },
  { key: "monday", name: "monday.com", toolkit: "monday", featured: false },
  { key: "granola", name: "Granola", toolkit: "granola", featured: false },
  { key: "attio", name: "Attio", toolkit: "attio", featured: false },
  { key: "intercom", name: "Intercom", toolkit: "intercom", featured: false },
  { key: "zapier", name: "Zapier", toolkit: "zapier", featured: false },
  { key: "huggingface", name: "Hugging Face", toolkit: "huggingface", featured: false },
  { key: "exa", name: "Exa", toolkit: "exa", featured: false },
  { key: "context7", name: "Context7", toolkit: "context7", featured: false },
  { key: "amplitude", name: "Amplitude", toolkit: "amplitude", featured: false },
  { key: "honeycomb", name: "Honeycomb", toolkit: "honeycomb", featured: false },
  { key: "gamma", name: "Gamma", toolkit: "gamma", featured: false },
  { key: "slack", name: "Slack", toolkit: "slack", featured: false },
];

export function appKeyFor(toolkit: string): string {
  return CATALOG.find((app) => app.toolkit === toolkit)?.key ?? toolkit;
}

export const ACCOUNT_ALIAS = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;

export function botConnections(listed: Connection[], grants: string[]): Connection[] {
  return listed.flatMap((entry) => {
    if (canUse(grants, appKeyFor(entry.integration), entry.name)) return [entry];
    if (entry.name === entry.id || !ACCOUNT_ALIAS.test(entry.name)) return [];
    return [{ ...entry, identityLabel: null }];
  });
}

export function toolkitTool(toolkit: string, slug: string): boolean {
  return /^[A-Z0-9]+(?:_[A-Z0-9]+)+$/.test(slug) && slug.startsWith(`${toolkit.toUpperCase()}_`);
}

export type ToolAddress = { integration: string; app: string; account: string; method: string; path: string };

export function parseToolAddress(path: string): ToolAddress | null {
  const [app, account, method, ...extra] = path.split("/");
  const integration = CATALOG.find(({ key }) => key === app)?.toolkit;
  if (!app || !account || !method || extra.length || !integration || !toolkitTool(integration, method)) return null;
  return { app, account, method, integration, path };
}

export function connectionAccount(
  label: string,
  connection: Connection,
  record?: AccountHealthRecord,
): ConnectionAccount {
  return {
    name: connection.name,
    identity: connection.identityLabel,
    ...mergeHealth(label, connection.lastHealth, record),
  };
}

export function appStatuses(connections: Connection[], records: Record<string, AccountHealthRecord>): ConnectionApp[] {
  return CATALOG.map(({ key, name, toolkit, featured }) => ({
    key,
    name,
    featured,
    accounts: connections
      .filter((c) => c.integration === toolkit)
      .map((c) => connectionAccount(name, c, records[`${key}/${c.name}`]))
      .sort((a, b) => a.name.localeCompare(b.name)),
  }));
}
