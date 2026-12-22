import type { ApprovalCard } from "@chitti/core/protocol";
import { nameWords, type Person, sameAddress } from "./people.logic.ts";

export type Change = { what: string; was: string; now: string };
type Draft = { headers: Map<string, string>; text: string };
type Outgoing = { people: Map<string, string[]>; headers: Map<string, string>; files: string[]; text: string };

const PEOPLE: string[] = ["to", "cc", "bcc"];
const LABELS = ["from", ...PEOPLE, "subject", "on", "attachments"];
const SAME_LABEL: Record<string, string> = { attachment: "attachments", attached: "attachments", recipient: "to" };
const NOT_SENT = ["phone", "why", "signature", "gmail thread"];
const REPLY = "Reply to Gmail thread";
const HEADER = /^[\s>*_]*([A-Za-z]{2,12})[*_]*\s*:[*_]*\s*(.*)$/;
const HIDDEN = /\]\(|<!--|<\/?[a-z][^@>]*>|^\s*\[[^\]]+\]:|(?![\u200d])\p{Cf}/imu;

const labelOf = (label: string) => SAME_LABEL[label.trim().toLowerCase()] ?? label.trim().toLowerCase();

function headerOf(line: string): [string, string] | null {
  const [, label = "", value = ""] = HEADER.exec(line) ?? [];
  const known = labelOf(label);
  return LABELS.includes(known) ? [known, plain(value.replace(/\*+\s*$/, ""))] : null;
}

const plain = (text: string) =>
  text
    .normalize("NFKC")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/(\*{1,3}|`)(?=\S)(.+?)(?<=\S)\1/g, "$2")
    .replace(/\s+/g, " ")
    .trim();

type Block = { quoted: boolean; lines: string[] };

function blocksOf(text: string): Block[] {
  const blocks: Block[] = [{ quoted: false, lines: [] }];
  let fenced = false;
  let inQuote = false;
  const start = (quoted: boolean) => blocks.push({ quoted, lines: [] });
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced;
      inQuote = false;
      start(fenced);
    } else if (fenced) blocks.at(-1)!.lines.push(line);
    else if (/^\s*>/.test(line) || (inQuote && line.trim())) {
      if (!inQuote) start(true);
      inQuote = true;
      blocks.at(-1)!.lines.push(line.replace(/^\s*>\s?/, ""));
    } else {
      if (inQuote || /^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) start(false);
      if (inQuote || !/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) blocks.at(-1)!.lines.push(line);
      inQuote = false;
    }
  }
  return blocks;
}

export function draftsIn(message: string): Draft[] {
  const drafts: Draft[] = [];
  let above: Map<string, string> | null = null;
  for (const { quoted, lines } of blocksOf(message)) {
    const first = quoted ? lines.findIndex((line) => line.trim()) : lines.findIndex((line) => headerOf(line));
    const headers = new Map<string, string>();
    let at = Math.max(first, 0);
    for (; at < lines.length; at++) {
      const header = headerOf(lines[at]!);
      if (header) headers.set(header[0], [headers.get(header[0]), header[1]].filter(Boolean).join(", "));
      else if (lines[at]!.trim()) break;
    }
    const text = lines.slice(at).join("\n").trim();
    const all: Map<string, string> = headers.size || !quoted || !above ? headers : above;
    const last = drafts.at(-1);
    if (quoted && last && !headers.size && !above) last.text += `\n${text}`;
    else if (!all.has("to") && !all.has("on")) {
      if (text) above = null;
    } else if (!text) above = all;
    else {
      drafts.push({ headers: all, text });
      above = null;
    }
  }
  return drafts;
}

const listOf = (text: string) =>
  text
    .split(/[,;]/)
    .map((each) => each.trim())
    .filter(Boolean);

function outgoingOf(card: ApprovalCard): Outgoing | null {
  const email = card.about?.kind === "email" ? card.about.email : null;
  const headers = new Map<string, string>();
  const people = new Map<string, string[]>();
  const files = card.file ? [card.file.name] : [];
  for (const [label, value] of card.rows) {
    const known = labelOf(label);
    if (NOT_SENT.includes(known) || (email && known === "account")) continue;
    if (known === "attachments") files.push(...listOf(value));
    else if (PEOPLE.includes(known)) people.set(known, listOf(value));
    else headers.set(known, plain(value));
  }
  if (email) {
    for (const [label, list] of [
      ["to", email.to],
      ["cc", email.cc],
      ["bcc", email.bcc ?? []],
    ] as const)
      people.set(label, [...new Set([...(people.get(label) ?? []), ...list])]);
    headers.set("from", plain(email.from ?? ""));
    headers.set("subject", plain(email.subject));
  }
  const text = email?.body ?? card.preview;
  if (!text?.trim() || card.payment) return null;
  return { people, headers, files, text };
}

const addressIn = (entry: string) => /[^\s<>"]+@[^\s<>"]+/.exec(entry)?.[0] ?? entry;
const key = (entry: string) => {
  const address = addressIn(entry);
  return /@|\d{7}/.test(address.replace(/[\s().-]/g, "")) ? sameAddress(address) : plain(entry).toLowerCase();
};

function sameFrom(shown: string | undefined, sent: string | undefined): boolean {
  if (sent === undefined) return shown === undefined;
  return Boolean(shown && sent) && key(shown!) === key(sent);
}

function shownOn(on: string | undefined, site: string | undefined): boolean {
  const host = URL.parse(site ?? "")?.hostname.replace(/^www\./, "");
  if (!on || !host) return false;
  const words: string[] = on.toLowerCase().match(/[\p{L}\p{N}.-]+/gu) ?? [];
  return words.includes(host) || words.includes(host.split(".")[0]!);
}

const tokens = (text: string) => plain(text).match(/\p{L}[\p{L}\p{M}']*|\p{N}+|[^\s\p{L}\p{N}]/gu) ?? [];
const isWord = (token: string) => /[\p{L}\p{N}]/u.test(token);

function changesIn(what: string, was: string, now: string): Change[] {
  const [a, b] = [tokens(was), tokens(now)];
  const same = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      same[i]![j] = a[i] === b[j] ? same[i + 1]![j + 1]! + 1 : Math.max(same[i + 1]![j]!, same[i]![j + 1]!);
  const changes: Change[] = [];
  let [i, j] = [0, 0];
  while (i < a.length || j < b.length) {
    const [gone, added]: [string[], string[]] = [[], []];
    while ((i < a.length || j < b.length) && !(i < a.length && j < b.length && a[i] === b[j])) {
      if (j >= b.length || (i < a.length && same[i + 1]![j]! >= same[i]![j + 1]!)) gone.push(a[i++]!);
      else added.push(b[j++]!);
    }
    if (gone.length || added.length) changes.push({ what, was: gone.join(" "), now: added.join(" ") });
    i++;
    j++;
  }
  return changes;
}

const LEAVE_OUT = /\b(without|remove|drop|skip|cut|lose|delete|leave out|take out|not|no|don[’']?t)\b/i;
const MOST_WORDS = 3_000;

export function changesFrom(
  draft: Draft,
  card: ApprovalCard,
  said: string,
  contacts: readonly Person[],
): Change[] | null {
  const sent = outgoingOf(card);
  const { headers } = draft;
  if (!sent || HIDDEN.test(draft.text) || HIDDEN.test(sent.text)) return null;
  if (sent.text.length > 12_000 || Math.max(tokens(draft.text).length, tokens(sent.text).length) > MOST_WORDS)
    return null;
  if (!sameFrom(headers.get("from"), sent.headers.get("from"))) return null;
  const files = (list: string[]) => JSON.stringify(list.map((file) => file.toLowerCase()).sort());
  const none = /^(none|no|-|)$/i;
  if (files(listOf(headers.get("attachments") ?? "").filter((file) => !none.test(file))) !== files(sent.files))
    return null;
  const extra = [...sent.headers].filter(([label]) => label !== "from" && label !== "subject");
  if (extra.some(([label, value]) => headers.get(label) !== value)) return null;

  const saidWords = new Set(tokens(said.toLowerCase()));
  const changes: Change[] = [];
  for (const label of PEOPLE) {
    const shown = listOf(headers.get(label) ?? "").filter((entry) => !none.test(entry));
    const now = sent.people.get(label) ?? [];
    const isShown = (entry: string) =>
      shown.some(
        (each) =>
          key(each) === key(entry) ||
          contacts
            .filter(({ name }) => key(name) === key(each))
            .map(({ address }) => key(address))
            .join() === key(entry),
      );
    const added = now.filter((entry) => !isShown(entry));
    const gone = shown.length - (now.length - added.length);
    if (added.some((entry) => !said.toLowerCase().includes(addressIn(entry).toLowerCase()))) return null;
    if (gone > 0) {
      const names = nameWords(said);
      const kept = new Set(now.map(key));
      const missing = shown.filter((entry) => !kept.has(key(entry)));
      if (missing.some((entry) => ![...nameWords(entry)].some((word) => names.has(word)))) return null;
    }
    if (added.length || gone > 0) changes.push({ what: label, was: shown.join(", "), now: now.join(", ") });
  }
  if (![...sent.people.values()].some((list) => list.length) && !shownOn(headers.get("on"), card.site)) return null;

  const subject = sent.headers.get("subject") ?? "";
  const shownSubject = headers.get("subject") ?? "";
  const reply = card.rows.some(([label]) => label === "Gmail thread") && subject === REPLY;
  if (reply && !/^re:/i.test(shownSubject)) return null;
  const words = [
    ...(reply ? [] : changesIn("subject", shownSubject, subject)),
    ...changesIn("text", draft.text, sent.text),
  ];
  const asked = words.every(({ was, now }) => {
    const added = now.split(" ").filter(isWord);
    if (!added.length) return LEAVE_OUT.test(said) && was.split(" ").some(isWord);
    return added.every((word) => saidWords.has(word.toLowerCase()));
  });
  return asked ? [...changes, ...words] : null;
}
