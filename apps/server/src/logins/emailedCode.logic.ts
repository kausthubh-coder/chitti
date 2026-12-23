import { mailedFrom } from "@chitti/core/jobSites.logic";
import { z } from "zod";
import { siteOf } from "./hosts.logic.ts";

type Part = { mimeType?: string | null; body?: { data?: string | null } | null; parts?: Part[] | null };
const Part: z.ZodType<Part> = z.lazy(() =>
  z.object({
    mimeType: z.string().nullish(),
    body: z.object({ data: z.string().nullish() }).nullish(),
    parts: z.array(Part).nullish(),
  }),
);

const Mail = z.object({
  messageTimestamp: z.union([z.number(), z.string()]),
  sender: z.string().nullish(),
  subject: z.string().nullish(),
  messageText: z.string().nullish(),
  payload: Part.nullish().catch(null),
});
export const MailPage = z.object({ messages: z.array(Mail).default([]), nextPageToken: z.string().nullish() });
export type Mail = z.infer<typeof Mail>;

export function arrivedAt({ messageTimestamp }: Pick<Mail, "messageTimestamp">): number {
  const numeric = Number(messageTimestamp);
  if (Number.isFinite(numeric)) return numeric < 1e12 ? numeric * 1000 : numeric;
  return Date.parse(String(messageTimestamp));
}

function sentFrom(sender: string): string | null {
  const address = /<([^<>]*)>\s*$/.exec(sender)?.[1] ?? sender;
  const domain = /^[^\s@,;<>"]+@([a-z0-9.-]+\.[a-z0-9-]+)$/i.exec(address.trim())?.[1];
  return domain ? siteOf(domain.toLowerCase()) : null;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function wordsOf(html: string): string {
  return html
    .replace(/<(style|script|head|title)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<\/?(?:p|div|br|tr|td|th|table|h[1-6]|li|ul|ol|section|center|hr)\b[^>]*>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&#(\d{1,6});/g, (_, code: string) => String.fromCodePoint(Math.min(Number(code), 0x10ffff)))
    .replace(/&([a-z]+);/gi, (whole, name: string) => ENTITIES[name.toLowerCase()] ?? whole);
}

function partText(part: Part, type: string): string {
  const own =
    part.mimeType?.toLowerCase().startsWith(type) && part.body?.data
      ? Buffer.from(part.body.data, "base64url").toString("utf8")
      : "";
  return [own, ...(part.parts ?? []).map((inner) => partText(inner, type))].filter(Boolean).join("\n");
}

function bodyOf({ messageText, payload }: Mail): string {
  const text =
    messageText?.trim() || (payload ? partText(payload, "text/plain") || partText(payload, "text/html") : "");
  return /<[a-z!/][^>]*>/i.test(text) ? wordsOf(text) : text;
}

const ABOUT_A_CODE = /\b(?:codes?|passcode|otp|pin)\b/i;
const NUMBER = /(?<![\w.,:/#$€£+@=&-])(?<!\d )(\d{3}[ -]\d{3}|\d{4,8})(?![\w/@%=&-]|[.,:]\d| \d)/g;
const LETTERED = /\b(?=[A-Z-]*\d)(?=[\d-]*[A-Z])[A-Z\d]+(?:-[A-Z\d]+)*\b/;
const YEAR = /^(?:19|20)\d\d$/;
const PLAIN_TOKEN = /\b(?:2FA|MFA|\d{1,2}[AP]M)\b/g;
const OTHER_CODE =
  /\b(?:promo|promotion|discount|coupon|gift|referral|zip|postal|post|area|country|error|qr) codes?\b/i;
const OTHER_NUMBER =
  /\b(?:ending|ends|account|order|phone|reference|ref|ticket|case|invoice|student|user|id)\b(?: (?:in|with|number|no))?\W*$/i;

function candidatesIn({ subject, ...mail }: Mail): string[] | "unsure" {
  const lines = [subject ?? "", ...bodyOf({ subject, ...mail }).split(/\r?\n/)]
    .map((line) => line.replace(/[\s\u200b-\u200f\u2060\ufeff]+/g, " ").trim())
    .filter(Boolean);
  if (!lines.some((line) => ABOUT_A_CODE.test(line))) return [];
  const found: string[] = [];
  for (const line of lines)
    for (const part of line.split(/(?<=[.!?])\s+/)) {
      const sentence = part.replace(PLAIN_TOKEN, "").trim();
      const matches = [...sentence.matchAll(NUMBER)];
      const numbers = matches.map((match) => match[1]!);
      const alone = numbers.length === 1 && sentence === numbers[0];
      const aboutACode = ABOUT_A_CODE.test(sentence);
      if (!alone && !aboutACode) {
        if (LETTERED.exec(sentence)?.[0] === sentence) return "unsure";
        continue;
      }
      if (LETTERED.test(sentence)) return "unsure";
      if (numbers.length && OTHER_CODE.test(sentence)) return "unsure";
      if (matches.some((match) => OTHER_NUMBER.test(sentence.slice(0, match.index)))) return "unsure";
      found.push(...numbers.filter((number) => alone || !YEAR.test(number)).map((number) => number.replace(/\D/g, "")));
    }
  return found;
}

export const sendersFor = (host: string) => [...new Set([siteOf(host), ...mailedFrom(host)])];

export function codeFrom(mails: readonly Mail[], site: string, since: number): string | "none" | "unsure" {
  const wanted = sendersFor(site);
  const from = Math.floor(since / 1000) * 1000;
  const codes = new Set<string>();
  for (const mail of mails) {
    if (!(arrivedAt(mail) >= from) || !wanted.includes(sentFrom(mail.sender ?? "") ?? "")) continue;
    const found = candidatesIn(mail);
    if (found === "unsure") return "unsure";
    for (const code of found) codes.add(code);
  }
  if (codes.size > 1) return "unsure";
  return [...codes][0] ?? "none";
}
