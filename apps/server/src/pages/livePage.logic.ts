import type { BotColor } from "@chitti/core/protocol";
import { TOKENS } from "@chitti/core/tokens.gen";

export const LIVE_PAGE_POLICY =
  "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'";

export const SHARED_PAGE_POLICY =
  "sandbox allow-popups allow-popups-to-escape-sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; media-src data:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'";

export const goneHtml = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light dark"><title>Not shared</title><body style="font:17px/1.5 system-ui;display:grid;place-content:center;min-height:90vh;margin:0;padding:24px;text-align:center"><h1 style="font-size:22px;margin:0">This page isn't shared anymore</h1></body></html>`;

export const PAGE_THEMES = ["light", "dark"] as const;
export type PageTheme = (typeof PAGE_THEMES)[number];

const USED = ["bg", "sunken", "card", "ink", "ink2", "ink3", "line", "line2", "good", "need", "bad"] as const;

function tokens(theme: PageTheme, color: BotColor): string {
  const values = TOKENS[theme];
  return [`color-scheme:${theme}`, ...USED.map((name) => `--${name}:${values[name]}`), `--bot:${values[color]}`].join(
    ";",
  );
}

export const themeCss = (color: BotColor): string =>
  `:root{${tokens("light", color)}}@media (prefers-color-scheme:dark){:root:not([data-theme=light]){${tokens("dark", color)}}}:root[data-theme=dark]{${tokens("dark", color)}}`;

export const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

export const jsonInScript = (json: string): string =>
  json
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");

export type PageFrame = {
  title: string;
  status: string;
  color: BotColor;
  theme: PageTheme | null;
  body: string;
  css: string;
  script: string;
};

export function framedPage({ title, status, color, theme, body, css, script }: PageFrame): string {
  return `<!doctype html><html lang="en"${theme ? ` data-theme="${theme}"` : ""}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><base target="_blank"><style>${themeCss(color)}${css}</style>${script ? `<script>${script}</script>` : ""}</head><body><header id="chitti-head"><h1>${escapeHtml(title)}</h1><p id="chitti-status">${escapeHtml(status)}</p></header><main id="chitti-page">${body}</main></body></html>`;
}

export function refreshPrompt(page: { title: string; file: string; data?: string }, how: string): string {
  const facts = page.data ? `Write what you find to ${page.data}` : `Put what you find in ${page.file}`;
  return [
    `Update his page "${page.title}". ${how.trim()}`,
    `${facts}, then call save_page with html "${page.file}"${page.data ? ` and data "${page.data}"` : ""}. Save it even when nothing changed, so the page shows you checked.`,
    "If you can't get the facts, don't save: the page keeps the last good version. Say what went wrong in one sentence.",
    "Otherwise write to him only when something new needs him. If nothing does, reply exactly [quiet].",
  ].join("\n");
}
