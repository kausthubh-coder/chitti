import { matchesHost } from "../logins/hosts.logic.ts";

export const DONE_TEXT = /is this your device|trust this browser|success|you're all set|logging you in/i;

export type PageNow = { id: string; host: string | null; text: () => Promise<string> };

export async function leftHost(watched: ReadonlySet<string>, host: string, pages: readonly PageNow[]) {
  for (const page of pages) {
    if (!watched.has(page.id)) continue;
    if (!page.host || !matchesHost(page.host, host)) return true;
    if (DONE_TEXT.test(await page.text())) return true;
  }
  return false;
}
