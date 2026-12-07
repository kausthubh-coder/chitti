import type { Browsers } from "../screen/browsers.ts";
import { isSessionCookie, signedInSites } from "./sessions.logic.ts";

const CHROME_SAMPLE_MS = 10_000;
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

export function watchSiteSessions(browsers: Browsers, hasBot: (botId: string) => boolean, changed: () => void) {
  type Sites = ReturnType<typeof signedInSites>;
  const known = new Map<string, { sites: Sites; timer?: ReturnType<typeof setTimeout> }>();
  let previous = new Set<string>();
  let sampling = false;
  let closed = false;

  async function read(botId: string, notify = false): Promise<Sites> {
    const cookies = await browsers.cookies(botId).catch(() => null);
    const before = known.get(botId);
    if (!cookies) return before?.sites ?? [];
    const now = Date.now();
    const sites = signedInSites(cookies, now);
    if (closed || !hasBot(botId)) return [];
    clearTimeout(before?.timer);
    const expiry = cookies.reduce(
      (earliest, c) =>
        isSessionCookie(c) && c.expiresAt !== null && c.expiresAt > now ? Math.min(earliest, c.expiresAt) : earliest,
      Infinity,
    );
    const timer = Number.isFinite(expiry)
      ? setTimeout(() => void read(botId, true), Math.min(expiry - now, MAX_TIMEOUT_MS))
      : undefined;
    timer?.unref();
    known.set(botId, { sites, timer });
    if ((notify || before) && JSON.stringify(sites) !== JSON.stringify(before?.sites ?? [])) changed();
    return sites;
  }

  const timer = setInterval(async () => {
    if (sampling) return;
    sampling = true;
    try {
      const active = new Set(await browsers.activeBots());
      const bots = new Set([...previous, ...active]);
      previous = active;
      await Promise.all([...bots].filter(hasBot).map((botId) => read(botId, true)));
    } finally {
      sampling = false;
    }
  }, CHROME_SAMPLE_MS);
  timer.unref();

  return {
    read,
    forget(botId: string) {
      clearTimeout(known.get(botId)?.timer);
      known.delete(botId);
    },
    close() {
      closed = true;
      clearInterval(timer);
      for (const { timer } of known.values()) clearTimeout(timer);
      known.clear();
    },
  };
}
