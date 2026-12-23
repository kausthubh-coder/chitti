export type CodeHints = {
  boxes: number;
  maxLength: number;
  pattern: string;
  inputMode: string;
  type: string;
  near: string;
  title: string;
};
export type CodePage = {
  host: string;
  address: string;
  loadedAt: string | null;
  title: string;
  ownTab: boolean;
  boxes: boolean;
  length: number | null;
  upTo: number;
  digits: boolean;
  sentTo: string | null;
};

const SHORTEST = 4;
const LONGEST = 10;
const UNSAID_LONGEST = 8;
const COUNTED = ["four", "five", "six", "seven", "eight", "nine", "ten"];
const SAYS_LENGTH = new RegExp(`\\b(\\d{1,2}|${COUNTED.join("|")})[- ](?:digit|character|letter|number)`, "i");
const SENT_TO = /\b(?:sent|e?-?mailed)\b[^\n]{0,60}?(?<![\w.+*•…-])([\w.+-]+@[\w-]+(?:\.[\w-]+)+)/i;
const SEND_NEW = /\b(?:re-?send|(?:send|get|request|email me)(?: me)?(?: an?)? (?:new|another))\b[^\n]{0,20}/i;

const possible = (length: number) => (length >= SHORTEST && length <= LONGEST ? length : null);

function saidLength({ boxes, pattern, near }: CodeHints): number | null {
  if (boxes > 1) return possible(boxes);
  const said = SAYS_LENGTH.exec(near)?.[1]?.toLowerCase();
  if (said) return possible(COUNTED.includes(said) ? COUNTED.indexOf(said) + SHORTEST : Number(said));
  return possible(Number(/^\^?(?:\\d|\[0-9\]|\[A-Za-z0-9\]|\[a-zA-Z0-9\])\{(\d+)\}\$?$/.exec(pattern)?.[1] ?? 0));
}

export function codePage(
  place: Pick<CodePage, "host" | "address" | "loadedAt" | "ownTab">,
  hints: CodeHints,
): CodePage {
  const { maxLength, pattern, inputMode, type, near, title } = hints;
  const letters = /\b(?:character|letter|alphanumeric)/i.test(near) || /a-z/i.test(pattern);
  const digits = ["numeric", "decimal", "tel"].includes(inputMode) || ["number", "tel"].includes(type);
  return {
    ...place,
    title,
    boxes: hints.boxes > 1,
    length: saidLength(hints),
    upTo: possible(maxLength) ?? UNSAID_LONGEST,
    digits: !letters && (digits || /\\d|0-9/.test(pattern) || /\bdigits?\b/i.test(near)),
    sentTo: SENT_TO.exec(near)?.[1]?.toLowerCase() ?? null,
  };
}

export const plainCode = (code: string) => code.replace(/[\s-]/g, "");

export function fits(code: string, { length, upTo, digits }: CodePage): boolean {
  if (length ? code.length !== length : code.length < SHORTEST || code.length > upTo) return false;
  return /^\d+$/.test(code) || (!digits && length !== null);
}

export const newCodeButton = (page: { controls: { label: string }[]; text: string }) =>
  [...page.controls.map(({ label }) => label), page.text]
    .map((text) => SEND_NEW.exec(text)?.[0].trim())
    .find(Boolean) ?? null;

const mailbox = (address: string) => {
  const [name = "", domain = ""] = address.trim().toLowerCase().split("@");
  const plain = name.replace(/\+.*$/, "");
  return ["gmail.com", "googlemail.com"].includes(domain)
    ? `${plain.replaceAll(".", "")}@gmail.com`
    : `${plain}@${domain}`;
};

export const sameMailbox = (a: string, b: string) => mailbox(a) === mailbox(b);
