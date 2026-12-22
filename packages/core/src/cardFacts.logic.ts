import { meetLink, paymentView, shortLink, siteLabel } from "./approval.logic.ts";
import { rowsWithoutBooking } from "./bookings.logic.ts";
import { appName } from "./brands.ts";
import { andList } from "./chat.logic.ts";
import { addressOf } from "./emailEdit.logic.ts";
import type { ApprovalCard, AppState } from "./protocol.ts";

export type Fact = { label: string; value: string; long: boolean };
export type CardFacts = { shown: Fact[]; folded: Fact[]; more: string };

const LINE = 36;
const FACTS_SHOWN = 5;
const LEAD_FACTS = 3;
const MENTIONS_SHOWN = 3;
const OPAQUE = /^(?=.*\d)[\w-]{12,}$/;
const NAMES_AN_ID = /(?:^|[_\s])ids?$|[a-z]I[dD]s?$/;
const MONEY = /[$€£₹]\s?\d(?:[\d,.]*\d)?|\b\d(?:[\d,.]*\d)?\s?(?:USD|EUR|GBP|INR)\b/g;
const ADDRESS = /[^\s<>"'(),;:]+@[^\s<>"'(),;:]+\.[a-z]{2,}/gi;
const DELETES = /\b(?:delet|remov|eras)/i;
const PUBLIC = /\b(?:public|publish|visib|audience|shared? with|posts? to)/i;
const MUST_KNOW =
  /\b(?:on|site|account|mailbox|card|pa(?:y|id|ys|yment)|total|amount|price|cost|fee|salary|charge|refund|to|cc|bcc|from|recipients?|risk|warning)\b/i;

export function plainLabel(raw: string): string {
  const label = raw.trim();
  if (/\s/.test(label) || !/_|^[a-z]/.test(label)) return label;
  const words = label
    .replace(/([a-z\d]{2})([A-Z])/g, "$1 $2")
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((word) => word.toLowerCase());
  if (words.length > 1 && /^ids?$/.test(words.at(-1)!)) words.pop();
  const plain = words.join(" ");
  return plain.charAt(0).toUpperCase() + plain.slice(1);
}

const CLOCK = /^(\d{4}-\d\d-\d\dT\d\d:\d\d)(?::\d\d(?:\.\d+)?)?(Z|[+-]\d\d:\d\d)?$/;

function timeWords(text: string): string | null {
  const [, clock, zone] = CLOCK.exec(text) ?? [];
  const at = clock ? new Date(`${clock}:00Z`) : null;
  if (!at || Number.isNaN(at.getTime())) return null;
  const words = at.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });
  return zone ? `${words} UTC${zone === "Z" ? "" : zone}` : words;
}

function parsed(text: string): unknown {
  if (!/^\s*[[{]/.test(text)) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const listed = (parts: string[]) => parts.map((part) => `- ${part.replaceAll("\n", "\n  ")}`).join("\n");

export function inWords(value: unknown, label = ""): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "string") {
    const inside = parsed(value);
    if (inside !== undefined) return inWords(inside, label);
    const text = value.trim();
    if (text === "true" || text === "false") return inWords(text === "true");
    return NAMES_AN_ID.test(label.trim()) && OPAQUE.test(text) ? "Picked by its ID" : (timeWords(text) ?? text);
  }
  if (typeof value !== "object") return String(value);
  if (Array.isArray(value)) {
    const parts = value.map((entry) => inWords(entry, label)).filter(Boolean);
    return parts.length < 2 || parts.every((part) => fits("", part)) ? parts.join(", ") : listed(parts);
  }
  const parts = Object.entries(value).flatMap(([key, entry]) => {
    const words = inWords(entry, key);
    return words ? [`${plainLabel(key)}: ${words}`] : [];
  });
  return parts.length < 2 ? parts.join("") : listed(parts);
}

function accountWords(value: string): string {
  const [, app, name, identity] = /^([\w.-]+)\/([^\s(]+)(?: \((.+)\))?$/.exec(value) ?? [];
  return app ? `${appName(app)} · ${name}${identity ? ` (${identity})` : ""}` : value;
}

const shownAs = (value: string) => (meetLink(value) ? "Google Meet, abc-defg-hij" : (shortLink(value)?.text ?? value));

function fits(label: string, value: string): boolean {
  return !value.includes("\n") && label.length + shownAs(value).length <= LINE;
}

export function factOf([name, raw]: readonly [string, string]): Fact {
  const label = plainLabel(name);
  const words = inWords(raw, name);
  const value = label === "Account" ? accountWords(words) : words;
  return { label, value, long: !fits(label, value) };
}

export const factsOf = (rows: readonly (readonly [string, string])[]): Fact[] =>
  rows.map(factOf).filter((fact) => fact.value);

const found = (text: string, pattern: RegExp) => text.match(pattern) ?? [];

const mustKnow = ({ label, value }: Fact) =>
  [MUST_KNOW, DELETES, PUBLIC].some((words) => words.test(label)) ||
  found(value, MONEY).length > 0 ||
  found(value, ADDRESS).length > 0;

export const detailRows = (card: Pick<ApprovalCard, "rows" | "now">): Fact[] =>
  factsOf([...card.rows, ...(card.now ?? [])]);

function unsaidRows(card: ApprovalCard): Fact[] {
  const from = card.about?.kind === "email" && card.about.email.from ? addressOf(card.about.email.from) : null;
  return detailRows({ ...card, rows: rowsWithoutBooking(card) }).filter(
    ({ label, value }) => !(from && label === "Account" && value.toLowerCase().includes(from)),
  );
}

const hisRows = (card: ApprovalCard, state: Pick<AppState, "bots" | "routines">) =>
  (card.onlyHeSees ?? []).map((row): [string, string] => [
    row.label,
    ("jobOf" in row ? state.bots[row.jobOf]?.bot.job : state.routines[row.promptOf]?.prompt) ?? "",
  ]);

export function cardFacts(card: ApprovalCard, open: Pick<AppState, "bots" | "routines"> | null = null): CardFacts {
  const on: [string, string][] =
    card.action === "pay" ? paymentView(card).rows : card.site && !card.about ? [["On", siteLabel(card.site)]] : [];
  const facts = [...factsOf(on), ...unsaidRows(card), ...(open ? factsOf(hisRows(card, open)) : [])];
  const plain = card.action === "delete" || facts.length <= FACTS_SHOWN ? [] : facts.filter((fact) => !mustKnow(fact));
  const rest = plain.slice(card.written?.length ? 0 : LEAD_FACTS);
  const folded = rest.length > 1 ? rest : [];
  return {
    shown: facts.filter((fact) => !folded.includes(fact)),
    folded,
    more: `${folded.length} more ${card.action === "submit" ? "answers" : "details"}`,
  };
}

export function showAll(text: string, about = ""): string {
  const mentions = [...new Set([...found(text, MONEY), ...found(text, ADDRESS)])];
  const more = mentions.length - MENTIONS_SHOWN;
  const names = more > 0 ? [...mentions.slice(0, MENTIONS_SHOWN), `${more} more`] : mentions;
  const all = DELETES.test(about)
    ? "Show all that gets deleted"
    : PUBLIC.test(about)
      ? "Show all that gets public"
      : "Show all";
  return names.length ? `${all}, with ${andList(names)}` : all;
}

export const foldAbout = (card: ApprovalCard) =>
  card.action === "delete" ? "deleted" : card.action === "post" ? "public" : "";
