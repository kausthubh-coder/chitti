import type { Page } from "playwright-core";

export const checkStays = (host: string, seconds: number) =>
  `${host} still shows a bot check${seconds ? ` after ${seconds} s` : ""}. If it says it is checking by itself, do something else and look at this tab again later. If it wants a click or a puzzle, that is his: need_you. For facts alone, another source may have them.`;

export function showsBotCheck(page: Page) {
  return page.evaluate(() => {
    const text = document.body?.innerText ?? "";
    if (text.length > 2000) return false;
    return (
      "_cf_chl_opt" in window ||
      /^(just a moment|vercel security checkpoint|ddos-guard)/i.test(document.title) ||
      /performing security verification|verifies you are not a bot|checking (your browser before|if the site connection is secure)/i.test(
        text,
      )
    );
  });
}
