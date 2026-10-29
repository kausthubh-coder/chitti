import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { Cdp } from "./cdp.ts";
import type { ChittiChrome } from "./chittiChrome.ts";
import { type CookieMeta, chromeExpiry, cookieSite } from "./sessions.logic.ts";

type LiveCookie = {
  name: string;
  domain: string;
  path: string;
  httpOnly: boolean;
  expires: number;
  session: boolean;
  partitionKey?: unknown;
};

const cookieFile = (profileDir: string) => join(profileDir, "Default", "Cookies");

async function liveCookieList(chrome: ChittiChrome) {
  return (await chrome.send<{ cookies: LiveCookie[] }>("Storage.getCookies")).cookies;
}

export async function liveCookies(chrome: ChittiChrome): Promise<CookieMeta[]> {
  return (await liveCookieList(chrome)).map((c) => ({
    domain: c.domain,
    name: c.name,
    httpOnly: c.httpOnly,
    expiresAt: c.session ? null : Math.round(c.expires * 1000),
  }));
}

export async function clearLiveSite(chrome: ChittiChrome, site: string) {
  const doomed = (await liveCookieList(chrome)).filter((c) => cookieSite(c.domain) === site);
  if (!doomed.length) return 0;
  const page = (await chrome.pages())[0] ?? (await chrome.open("about:blank"));
  const cdp = new Cdp(page.webSocketDebuggerUrl);
  try {
    await cdp.ready;
    for (const c of doomed)
      await cdp.send("Network.deleteCookies", {
        name: c.name,
        domain: c.domain,
        path: c.path,
        ...(c.partitionKey ? { partitionKey: c.partitionKey } : {}),
      });
  } finally {
    cdp.close();
  }
  return doomed.length;
}

export function savedCookies(profileDir: string): CookieMeta[] {
  if (!existsSync(cookieFile(profileDir))) return [];
  const db = new Database(cookieFile(profileDir), { readonly: true });
  try {
    return db
      .query<{ host_key: string; name: string; is_httponly: number; expires_utc: number; has_expires: number }, []>(
        "SELECT host_key, name, is_httponly, expires_utc, has_expires FROM cookies",
      )
      .all()
      .map((r) => ({
        domain: r.host_key,
        name: r.name,
        httpOnly: r.is_httponly === 1,
        expiresAt: chromeExpiry(r.expires_utc, r.has_expires === 1),
      }));
  } finally {
    db.close();
  }
}

export function clearSavedSite(profileDir: string, site: string) {
  if (!existsSync(cookieFile(profileDir))) return 0;
  const db = new Database(cookieFile(profileDir));
  try {
    const hosts = db
      .query<{ host_key: string }, []>("SELECT DISTINCT host_key FROM cookies")
      .all()
      .map((r) => r.host_key)
      .filter((h) => cookieSite(h) === site);
    let removed = 0;
    const remove = db.prepare("DELETE FROM cookies WHERE host_key = ?");
    for (const h of hosts) removed += remove.run(h).changes;
    return removed;
  } finally {
    db.close();
  }
}
