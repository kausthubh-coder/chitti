import { z } from "zod";
import { type CodePage, fits, plainCode } from "./codePage.logic.ts";
import { domainOf, type Letter, type Refusal, servesManyEmployers, type Tie, tieOf } from "./codeSenders.logic.ts";

type Part = { mimeType?: string | null; body?: { data?: string | null } | null; parts?: Part[] | null };
const Part: z.ZodType<Part> = z.lazy(() =>
  z.object({
    mimeType: z.string().nullish(),
    body: z.object({ data: z.string().nullish() }).nullish(),
    parts: z.array(Part).nullish(),
  }),
);
const Headers = z.object({ headers: z.array(z.object({ name: z.string(), value: z.string() })).nullish() });

export const Mail = z.object({
  messageId: z.string().nullish(),
  messageTimestamp: z.union([z.number(), z.string()]),
  sender: z.string().nullish(),
  subject: z.string().nullish(),
  messageText: z.string().nullish(),
  payload: z.intersection(Part, Headers).nullish().catch(null),
  preview: z
    .union([z.string(), z.object({ body: z.string().nullish() })])
    .nullish()
    .catch(null),
});
export const MailPage = z.object({ messages: z.array(Mail).default([]), nextPageToken: z.string().nullish() });
export type Mail = z.infer<typeof Mail>;

export type Starts = { opened: number; step: number; recent: number; used: ReadonlySet<string> };
export type Why =
  | "no_mail"
  | "several_codes"
  | "unclear"
  | "expired"
  | "other_employer"
  | "unexpected_sender"
  | "not_real"
  | "other_mailbox"
  | "no_mailbox"
  | "unreadable";
export type NoCode = { why: Why; from: string[] };
export type Found = { code: string; sure: boolean };

export function arrivedAt({ messageTimestamp }: Pick<Mail, "messageTimestamp">): number {
  const numeric = Number(messageTimestamp);
  if (Number.isFinite(numeric)) return numeric < 1e12 ? numeric * 1000 : numeric;
  return Date.parse(String(messageTimestamp));
}

const PREVIEW_WHOLE = 100;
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

function previewText(preview: Mail["preview"]): string {
  const text = (typeof preview === "string" ? preview : preview?.body) ?? "";
  return text.length > PREVIEW_WHOLE ? text.replace(/\S+$/, "") : text;
}

function textsOf({ messageText, payload, preview }: Mail): string[] {
  const texts = [
    messageText,
    payload && partText(payload, "text/plain"),
    payload && partText(payload, "text/html"),
    previewText(preview),
  ];
  const read = texts.flatMap((text) => (text?.trim() ? [/<[a-z!/][^>]*>/i.test(text) ? wordsOf(text) : text] : []));
  return read.length ? read : [""];
}

function checkedByGmail({ payload }: Mail): Letter["checked"] {
  const result = payload?.headers?.find(
    ({ name, value }) => /^authentication-results$/i.test(name) && /^\s*mx\.google\.com\s*;/i.test(value),
  )?.value;
  if (!result) return "no_check";
  const dmarc = /\bdmarc=(\w+)/i.exec(result)?.[1]?.toLowerCase();
  return dmarc === "pass" || dmarc === "fail" ? dmarc : "no_dmarc";
}

const letterOf = (mail: Mail): Letter => ({
  sender: mail.sender ?? "",
  subject: mail.subject ?? "",
  text: textsOf(mail).join("\n"),
  checked: checkedByGmail(mail),
});

const ABOUT_A_CODE = /\b(?:codes?|passcode|otp|pin)\b/i;
const TOKEN = /(?<![\w.,/#$€£+@=&-])(?<!\d[ :])(\d{3}[ -]\d{3}|[A-Za-z\d]{4,10})(?![\w/@%=&-]|[.,:]\d| \d|\.[a-z]{2})/g;
const LETTERED = /\b(?=[A-Z-]*\d)(?=[\d-]*[A-Z])[A-Z\d]+(?:-[A-Z\d]+)*\b/g;
const YEAR = /^(?:19|20)\d\d$/;
const PLAIN_TOKEN = /\b(?:2FA|MFA|\d{1,2}[AP]M)\b/g;
const DECORATION = /[*_|]+/g;
const NEXT_SENTENCE = /(?<=[.!?])(?<!\b(?:inc|corp|co|ltd|llc|mr|mrs|ms|dr)\.)\s+/i;
const OTHER_CODE =
  /\b(?:promo|promotion|discount|coupon|gift|referral|zip|postal|post|area|country|error|qr) codes?\b/i;
const OTHER_NUMBER =
  /\b(?:ending|ends|account|order|phone|reference|ref|ticket|case|invoice|student|user|id)\b(?: (?:in|with|number|no))?\W*$/i;
const JOB_NUMBER = /\b(?:job|requisition|req)\b(?: (?:number|no|id))?\W*$/i;
const RIGHT_BEFORE = /(?::|\bis|\bare|\bcode|\benter|\buse)\W*$/i;
const RIGHT_AFTER = /^\W*is your\b/i;

const mixedCase = (word: string) => /[a-z]/.test(word) && /[A-Z]/.test(word.slice(1));

function codesInText(subject: string, body: string, page: CodePage): { fitting: string[]; doubtful: boolean } {
  const lines = [subject, ...body.split(/\r?\n/)]
    .map((line) =>
      line
        .replace(DECORATION, " ")
        .replace(/[\s\u200b-\u200f\u2060\ufeff]+/g, " ")
        .trim(),
    )
    .filter(Boolean);
  if (!lines.some((line) => ABOUT_A_CODE.test(line))) return { fitting: [], doubtful: false };
  const pointedAt = new Set<string>();
  const mentioned = new Set<string>();
  let doubtful = false;
  for (const line of lines)
    for (const part of line.split(NEXT_SENTENCE)) {
      const sentence = part.replace(PLAIN_TOKEN, "").trim();
      const about = ABOUT_A_CODE.test(sentence);
      const bare = sentence.replace(/^\W+|\W+$/g, "");
      const lettered = sentence.match(LETTERED)?.filter((token) => about || token === bare) ?? [];
      if (lettered.some((token) => !fits(token, page))) doubtful = true;
      for (const { 1: token = "", index } of sentence.matchAll(TOKEN)) {
        const before = sentence.slice(0, index);
        const code = plainCode(token);
        const alone = token === bare;
        if (!(about || alone) || !fits(code, page) || JOB_NUMBER.test(before)) continue;
        if (YEAR.test(code) && !alone) continue;
        const pointed = alone || RIGHT_BEFORE.test(before) || RIGHT_AFTER.test(sentence.slice(index + token.length));
        if (!/\d/.test(code) && !(pointed && (mixedCase(code) || code === code.toUpperCase()))) continue;
        if (about && (OTHER_CODE.test(sentence) || OTHER_NUMBER.test(before))) doubtful = true;
        else (pointed ? pointedAt : mentioned).add(code);
      }
    }
  if (page.length === null) return { fitting: [...pointedAt, ...mentioned], doubtful };
  return { fitting: [...(pointedAt.size ? pointedAt : mentioned)], doubtful };
}

type Read = { from: string; tie: Tie; refusals: Refusal[]; codes: string[]; doubtful: boolean; at: number };

function readMail(mail: Mail, page: CodePage): Read {
  const read = {
    from: domainOf(mail.sender ?? "") ?? "an address it can't read",
    ...tieOf(letterOf(mail), page),
    at: arrivedAt(mail),
  };
  let doubtful = false;
  for (const body of textsOf(mail)) {
    const { fitting, ...found } = codesInText(mail.subject ?? "", body, page);
    doubtful ||= found.doubtful;
    if (fitting.length) return { ...read, codes: fitting, doubtful };
  }
  return { ...read, codes: [], doubtful };
}

export const needsGmailsCheck = (mail: Mail, page: CodePage) => {
  const { codes, doubtful } = readMail(mail, page);
  return !mail.payload?.headers?.length && (codes.length > 0 || doubtful);
};

const codesOf = (reads: readonly Read[]) => [...new Set(reads.flatMap(({ codes }) => codes))];
const none = (why: Why, reads: readonly Read[] = []): NoCode => ({
  why,
  from: [...new Set(reads.map(({ from }) => from))],
});

function onlyCode(reads: readonly Read[], page: CodePage): string | NoCode {
  const [code, ...more] = codesOf(reads);
  if (page.length === null && reads.some(({ doubtful }) => doubtful)) return none("unclear", reads);
  if (more.length) return none("several_codes", reads);
  return code ?? none("unclear", reads);
}

const cameBy = (at: number, start: number) => at >= Math.floor(start / 1000) * 1000;
const wasUsed = ({ codes }: Read, { used }: Starts) => codes.some((code) => used.has(code));
const lastsAsLongAsThePage = (tie: Tie, page: CodePage) =>
  tie === "own_named" || (tie === "own" && !servesManyEmployers(page.host));

export function judge(mails: readonly Mail[], page: CodePage, starts: Starts): Found | NoCode {
  const all = mails.map((mail) => readMail(mail, page)).filter(({ codes, doubtful }) => codes.length || doubtful);
  const unused = all.filter((read) => !wasUsed(read, starts));
  const after = (reads: readonly Read[], start: number) => reads.filter(({ at }) => cameBy(at, start));
  const tied = (reads: readonly Read[], ...ties: Tie[]) => reads.filter(({ tie }) => ties.includes(tie));
  const now = after(unused, starts.recent);
  const lasting = after(unused, starts.step).filter(
    ({ tie, codes }) => codes.length && lastsAsLongAsThePage(tie, page),
  );
  const newest = (tie: Tie) =>
    tied(lasting, tie)
      .toSorted((a, b) => b.at - a.at)
      .slice(0, 1);

  const own = [tied(now, "own_named"), newest("own_named"), tied(now, "own"), newest("own")].find(
    (reads) => reads.length,
  );
  if (own) {
    const sinceStep = after(own, starts.step);
    const code = onlyCode(sinceStep.length ? sinceStep : own, page);
    return typeof code === "string" ? { code, sure: true } : code;
  }
  const others = now.filter(({ codes }) => codes.length);
  const vouched = tied(others, "employer", "names_page");
  if (vouched.length) {
    const code = onlyCode(others, page);
    return typeof code === "string" ? { code, sure: false } : code;
  }
  const expired = tied(all, "own_named", "own").filter(({ codes }) => codes.length);
  if (expired.length) return none("expired", expired);
  for (const why of ["other_employer", "not_real"] as const) {
    const those = tied(others, why);
    if (those.length) return none(why, those);
  }
  if (others.length) return none("unexpected_sender", others);
  return none(starts.opened < starts.recent ? "expired" : "no_mail");
}

export function counts(mails: readonly Mail[], page: CodePage, starts: Starts): string {
  const reads = mails.map((mail) => readMail(mail, page));
  const withCode = reads.filter(({ codes, doubtful }) => codes.length || doubtful);
  const outcome = (read: Read) => {
    const { tie, at, codes } = read;
    if (wasUsed(read, starts)) return "used";
    if (!cameBy(at, lastsAsLongAsThePage(tie, page) ? Math.min(starts.step, starts.recent) : starts.recent))
      return "too_early";
    if (!codes.length) return "unclear";
    return tie;
  };
  const grouped = [...new Set(withCode.map(outcome))].map((name) => {
    const those = withCode.filter((read) => outcome(read) === name);
    const senders = those.map(({ from, refusals }) => (name === "unexpected" ? `${from}:${refusals.join("+")}` : from));
    return `${name}=${those.length}(${[...new Set(senders)].join()})`;
  });
  return [`read=${mails.length}`, `without_code=${mails.length - withCode.length}`, ...grouped].join(" ");
}

export function whyNoCode({ why, from }: NoCode, page: Pick<CodePage, "sentTo">): string {
  const senders = from.join(" and ");
  switch (why) {
    case "no_mail":
      return "No mail with a code came.";
    case "several_codes":
      return `More than one code fits (from ${senders}), so Chitti didn't guess.`;
    case "unclear":
      return `A mail about a code came from ${senders}, but no code in it clearly fits this page.`;
    case "expired":
      return senders
        ? `The code from ${senders} is older than this step, so it has probably expired.`
        : "The code this page asked for has probably expired.";
    case "other_employer":
      return `The code from ${senders} is for another employer.`;
    case "unexpected_sender":
      return `A code came from ${senders}, and Chitti can't tell that it belongs to this page.`;
    case "not_real":
      return `A mail says it is from ${senders}, but Gmail says it isn't.`;
    case "other_mailbox":
      return `The page sent the code to ${page.sentTo}, and this bot can't read that mailbox.`;
    case "no_mailbox":
      return "This bot can't read a mailbox without asking.";
    case "unreadable":
      return "Chitti couldn't read the mailbox.";
  }
}
