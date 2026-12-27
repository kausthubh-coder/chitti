import { decodeEntities } from "../text.logic.ts";

export type PageText = {
  title: string;
  text: string;
  noscript: string;
  hasScripts: boolean;
  asksPassword: boolean;
};

const SKIPPED = new Set(
  "script style noscript template svg nav aside footer iframe object button select textarea dialog".split(" "),
);
const PARAGRAPHS = new Set("p h1 h2 h3 h4 h5 h6 blockquote pre table section article main figure dl".split(" "));
const LINES = new Set("div li tr dt dd header address figcaption details summary fieldset form caption hr".split(" "));
const MAIN_SHARE = 4;
const MAX_LINK = 300;

const HIDDEN_CHARACTERS = /[^\P{Cc}\n\t]|\p{Bidi_Control}|[\u{E0000}-\u{E007F}]/gu;

export const visible = (text: string) => text.replace(/\r\n?/g, "\n").replace(HIDDEN_CHARACTERS, "");

const isMenu = (element: HTMLRewriterTypes.Element) =>
  element.getAttribute("role") === "navigation" ||
  (element.tagName === "a" && element.hasAttribute("hreflang") && element.hasAttribute("lang"));

const isHidden = (element: HTMLRewriterTypes.Element) =>
  element.hasAttribute("hidden") ||
  element.getAttribute("aria-hidden") === "true" ||
  /display:\s*none|visibility:\s*hidden/i.test(element.getAttribute("style") ?? "");

function whenClosed(element: HTMLRewriterTypes.Element, then: () => void) {
  try {
    element.onEndTag(then);
  } catch {
    then();
  }
}

function webLink(href: string | null, base: string): string | null {
  if (!href || href.startsWith("#")) return null;
  const url = URL.parse(href, base);
  return url && /^https?:$/.test(url.protocol) && url.href.length <= MAX_LINK ? url.href : null;
}

export function pageText(html: string, base: string): PageText {
  const parts: string[] = [];
  const mains: [number, number][] = [];
  const lists: { ordered: boolean; count: number }[] = [];
  let title = "";
  let noscript = "";
  let hasScripts = false;
  let asksPassword = false;
  let raw = "";
  let skipping = 0;
  let inTitle = 0;
  let inNoscript = 0;
  let inPre = 0;
  let mainFrom: number | null = null;
  let link: { from: number; href: string } | null = null;
  let gap = 0;
  let prefix = "";
  let cells = 0;
  let spaced = true;

  const put = (text: string) => {
    if (gap && parts.length) parts.push("\n".repeat(gap));
    if (gap) spaced = true;
    gap = 0;
    if (prefix) parts.push(prefix);
    prefix = "";
    parts.push(text);
    spaced = /\s$/.test(text);
  };
  const leave = (lines: number) => {
    gap = Math.max(gap, lines);
  };
  const write = (text: string) => {
    if (inPre) return put(text);
    const flat = text.replace(/\s+/g, " ");
    const next = gap || spaced ? flat.trimStart() : flat;
    if (next) put(next);
  };
  const closeLink = () => {
    if (!link) return;
    const { from, href } = link;
    link = null;
    const label = parts.splice(from).join("");
    const before = /^\s*(?:(?:#+|-|\d+\.) )*/.exec(label)?.[0] ?? "";
    const words = label.slice(before.length).trimEnd();
    const after = label.slice(before.length + words.length);
    parts.push(words ? `${before}[${words.replace(/\s+/g, " ")}](${href})${after}` : label);
    let holdsMain = false;
    while ((mains.at(-1)?.[0] ?? -1) >= from) holdsMain = Boolean(mains.pop());
    if (holdsMain) mains.push([from, parts.length]);
    if (mainFrom !== null) mainFrom = Math.min(mainFrom, from);
  };

  const opened = (element: HTMLRewriterTypes.Element) => {
    const tag = element.tagName;
    if (tag === "script") hasScripts = true;
    if (tag === "input" && element.getAttribute("type")?.toLowerCase() === "password") asksPassword = true;
    if (skipping) return;
    if (tag === "title") {
      inTitle++;
      return whenClosed(element, () => inTitle--);
    }
    if (SKIPPED.has(tag) || (tag === "header" && mainFrom === null) || isMenu(element) || isHidden(element)) {
      const noScripts = tag === "noscript" ? 1 : 0;
      skipping++;
      inNoscript += noScripts;
      return whenClosed(element, () => {
        skipping--;
        inNoscript -= noScripts;
      });
    }
    if (tag === "br") {
      gap = Math.min(gap + 1, 2);
      return;
    }
    if (tag === "a") {
      const href = link ? null : webLink(decodeEntities(element.getAttribute("href") ?? ""), base);
      if (!href) return;
      link = { from: parts.length, href };
      return whenClosed(element, closeLink);
    }
    if (tag === "code" && !inPre) {
      write("`");
      return whenClosed(element, () => put("`"));
    }
    if (tag === "td" || tag === "th") {
      if (cells++ && !gap) put(" | ");
      return;
    }
    const isList = tag === "ul" || tag === "ol";
    const isMain =
      mainFrom === null && (tag === "main" || tag === "article" || element.getAttribute("role") === "main");
    const lines = isList ? (lists.length ? 1 : 2) : PARAGRAPHS.has(tag) ? 2 : LINES.has(tag) ? 1 : 0;
    if (!lines && !isMain) return;
    const level = Number(/^h([1-6])$/.exec(tag)?.[1] ?? 0);
    if (isMain) mainFrom = parts.length;
    if (!prefix || tag === "li") leave(lines);
    if (isList) lists.push({ ordered: tag === "ol", count: 0 });
    if (tag === "tr") cells = 0;
    if (tag === "li") {
      const list = lists.at(-1);
      prefix = `${"  ".repeat(Math.min(Math.max(lists.length - 1, 0), 6))}${list?.ordered ? `${++list.count}.` : "-"} `;
    }
    if (level) prefix = `${prefix}${"#".repeat(level)} `;
    if (tag === "pre") {
      put("```\n");
      inPre++;
    }
    whenClosed(element, () => {
      if (tag === "pre") {
        inPre--;
        put("\n```");
      }
      if (isList) lists.pop();
      if (level || tag === "li") prefix = "";
      if (isMain && mainFrom !== null) {
        mains.push([mainFrom, parts.length]);
        mainFrom = null;
      }
      leave(lines);
    });
  };

  new HTMLRewriter()
    .on("*", { element: opened })
    .onDocument({
      text(chunk) {
        raw += chunk.text;
        if (!chunk.lastInTextNode) return;
        const text = raw;
        raw = "";
        if (inTitle) title += decodeEntities(text);
        else if (inNoscript) noscript += text;
        else if (!skipping) write(decodeEntities(text));
      },
    })
    .transform(html);

  if (mainFrom !== null) mains.push([mainFrom, parts.length]);
  const whole = parts.join("").trim();
  const main = mains
    .map(([from, to]) => parts.slice(from, to).join("").trim())
    .filter(Boolean)
    .join("\n\n");
  return {
    title: visible(title).replace(/\s+/g, " ").trim(),
    text: visible(main.length * MAIN_SHARE >= whole.length ? main : whole),
    noscript,
    hasScripts,
    asksPassword,
  };
}
