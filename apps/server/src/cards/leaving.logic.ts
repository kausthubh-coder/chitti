import { matchesHost } from "../logins/hosts.logic.ts";

export const DONE_TEXT = /is this your device|trust this browser|success|you're all set|logging you in/i;
const SIGN_IN_PATH = /sign-?in|log-?in|accountchooser|identifier/i;
const SIGN_IN_TEXT = /sign in to|log in to|choose an account|use another account/i;

export type PageNow = { id: string; host: string | null; path: string; text: () => Promise<string> };
export type Leaving = "done" | "back" | false;

export async function leftHost(
  watched: ReadonlySet<string>,
  host: string,
  pages: readonly PageNow[],
): Promise<Leaving> {
  for (const page of pages) {
    if (!watched.has(page.id)) continue;
    const text = await page.text();
    if (page.host && matchesHost(page.host, host)) {
      if (DONE_TEXT.test(text)) return "done";
      continue;
    }
    return SIGN_IN_PATH.test(page.path) || SIGN_IN_TEXT.test(text) ? "back" : "done";
  }
  return false;
}
