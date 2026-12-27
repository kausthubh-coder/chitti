import type { ToolUse } from "@chitti/core/protocol";
import type { PageText } from "./pageText.logic.ts";

export class PageProblem extends Error {
  constructor(
    message: string,
    readonly outcome: Extract<ToolUse["outcome"], "refused" | "failed"> = "failed",
  ) {
    super(message);
  }
}

const SIGN_IN = "This page needs a sign-in. Open it in Chrome.";
const BLOCKED = "This site turns away automatic readers. Open it in Chrome.";
const NEEDS_JAVASCRIPT = "This page needs Chrome because it's built with JavaScript.";

const SIGN_IN_PATH = /(?:^|[/._-])(?:log-?in|log-?on|sign-?in|sign-?on|sso)(?:[/._-]|$)/i;
const SIGN_IN_HOST = /^(?:accounts?|auth|login|signin|sso|idp)\./i;
const BOT_CHECK = /just a moment|attention required|are you (?:a )?(?:human|robot)|verify(?:ing)? you are human/i;
const WANTS_JAVASCRIPT = /java\s?script/i;

const SHORT_PAGE = 600;
const NEARLY_EMPTY = 200;
const EMPTY = 40;

const isSignIn = (url: URL) => SIGN_IN_HOST.test(url.hostname) || SIGN_IN_PATH.test(url.pathname);

export function problemWithAnswer(asked: URL, page: { url: URL; status: number; botCheck: boolean }): string | null {
  const { status } = page;
  if (page.botCheck) return BLOCKED;
  if (status === 401 || status === 407) return SIGN_IN;
  if (status === 402) return "This page is only for people who pay for it.";
  if (status === 403 || status === 429 || status === 451) return `${BLOCKED} (It answered ${status}.)`;
  if (status === 404 || status === 410)
    return `The site says there's no page at this address. (It answered ${status}.)`;
  if (status >= 500) return `The site has a problem right now. Try again later. (It answered ${status}.)`;
  if (status < 200 || status >= 300) return `The site didn't send a page. (It answered ${status}.)`;
  return isSignIn(page.url) && !isSignIn(asked) ? SIGN_IN : null;
}

export function problemWithText(page: PageText): string | null {
  const { length } = page.text;
  if (length < SHORT_PAGE && BOT_CHECK.test(`${page.title}\n${page.text}`)) return BLOCKED;
  if (length < SHORT_PAGE && page.asksPassword) return SIGN_IN;
  if (
    page.hasScripts &&
    (length < EMPTY || (length < NEARLY_EMPTY && WANTS_JAVASCRIPT.test(page.text + page.noscript)))
  )
    return NEEDS_JAVASCRIPT;
  return length ? null : "This page has no text to read. Open it in Chrome to see it.";
}
