import { siteOf } from "./hosts.logic.ts";

export type CookieMeta = { domain: string; name: string; httpOnly: boolean; expiresAt: number | null };

const SESSION_NAME = /sess|auth|login|jwt|psid|osid|lsid|remember|(^|[^a-z])sid(?![a-z])/i;
const SCRIPT_SET_SESSION = /^(__session|session-token|li_at)$/;
const CHROME_EPOCH_OFFSET_MS = 11_644_473_600_000;

export function cookieSite(domain: string) {
  return siteOf(domain.replace(/^\./, "").toLowerCase());
}

export function chromeExpiry(expiresUtc: number, hasExpires: boolean): number | null {
  return hasExpires ? Math.round(expiresUtc / 1000 - CHROME_EPOCH_OFFSET_MS) : null;
}

export function isSessionCookie(cookie: Pick<CookieMeta, "name" | "httpOnly">) {
  return (cookie.httpOnly && SESSION_NAME.test(cookie.name)) || SCRIPT_SET_SESSION.test(cookie.name);
}

function laterExpiry(a: number | null, b: number | null) {
  if (a === null) return b;
  if (b === null) return a;
  return Math.max(a, b);
}

export function signedInSites(cookies: CookieMeta[], now: number): { site: string; expiresAt: number | null }[] {
  const sites = new Map<string, number | null>();
  for (const c of cookies) {
    if (!isSessionCookie(c) || (c.expiresAt !== null && c.expiresAt <= now)) continue;
    const site = cookieSite(c.domain);
    sites.set(site, laterExpiry(sites.get(site) ?? null, c.expiresAt));
  }
  return [...sites].map(([site, expiresAt]) => ({ site, expiresAt })).sort((a, b) => a.site.localeCompare(b.site));
}
