import { randomInt } from "node:crypto";

export type PasswordRules = { length: number; symbols: string };

const LOWER = "abcdefghijkmnopqrstuvwxyz";
const UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const DIGITS = "23456789";
const SYMBOLS = "!@#$%*";
const USUAL_LENGTH = 16;
const LONGEST = 64;
export const SHORTEST = 8;

const NO_SYMBOLS =
  /\b(?:no|without|not (?:contain|include|use)|(?:can(?:no|')t|must not|may not|don't) (?:contain|include|use|have))(?: any)? (?:special characters?|symbols?|punctuation)\b|\b(?:only|just) letters and (?:numbers|digits)\b|\bletters and (?:numbers|digits) only\b|\balphanumeric only\b/i;
const NAMED_SYMBOLS = /\b(?:special characters?|symbols?)\b[^\n!@#$%*^&]{0,40}((?:[^\w\s](?:[\s,]|or\b|and\b)*){2,})/gi;
const COUNTED = "characters?|chars?|letters";
const AT_MOST = [
  new RegExp(`\\b\\d{1,3}\\s*(?:-|–|to|and)\\s*(\\d{1,3})\\s*(?:${COUNTED})`, "gi"),
  new RegExp(
    `\\b(?:at most|up to|maximum(?: of)?|max\\.?|no (?:more|longer) than)[\\s:]*(\\d{1,3})\\s*(?:${COUNTED})`,
    "gi",
  ),
  /\bmax(?:imum)?\.? (?:password )?length(?: is| of)?[\s:]*(\d{1,3})/gi,
  new RegExp(`\\b(\\d{1,3})\\s*(?:${COUNTED})\\s*(?:or (?:fewer|less)|max(?:imum)?|at most)\\b`, "gi"),
];
const AT_LEAST = [
  new RegExp(`\\b(\\d{1,3})\\s*(?:-|–|to|and)\\s*\\d{1,3}\\s*(?:${COUNTED})`, "gi"),
  new RegExp(
    `\\b(?:at least|minimum(?: of)?|min\\.?|no (?:fewer|less|shorter) than)[\\s:]*(\\d{1,3})\\s*(?:${COUNTED})`,
    "gi",
  ),
  /\bmin(?:imum)?\.? (?:password )?length(?: is| of)?[\s:]*(\d{1,3})/gi,
  new RegExp(`\\b(\\d{1,3})\\s*(?:${COUNTED})\\s*(?:or (?:more|longer)|min(?:imum)?|at least)\\b`, "gi"),
];

const numbersIn = (text: string, patterns: readonly RegExp[]) =>
  patterns
    .flatMap((pattern) => [...text.matchAll(pattern)].map((match) => Number(match[1])))
    .filter((count) => count >= SHORTEST);

export function passwordRules({ text, min, max }: { text: string; min: number; max: number }): PasswordRules {
  const longest = Math.min(LONGEST, ...numbersIn(text, AT_MOST), ...(max > 0 ? [max] : []));
  const shortest = Math.max(0, min, ...numbersIn(text, AT_LEAST));
  const named = [...text.matchAll(NAMED_SYMBOLS)].map((match) => match[1]!).join("");
  const allowed = [...SYMBOLS].filter((symbol) => named.includes(symbol)).join("");
  return {
    length: Math.min(longest, Math.max(USUAL_LENGTH, shortest)),
    symbols: NO_SYMBOLS.test(text) ? "" : allowed || SYMBOLS,
  };
}

const pick = (from: string) => from[randomInt(from.length)]!;

export function newPassword({ length, symbols }: PasswordRules): string {
  const sets = [LOWER, UPPER, DIGITS, ...(symbols ? [symbols] : [])];
  for (;;) {
    const letters = Array.from({ length }, () => pick(sets.join("")));
    const fits =
      sets.every((set) => letters.some((letter) => set.includes(letter))) &&
      letters.every((letter, at) => letter !== letters[at - 1]) &&
      !symbols.includes(letters[0]!);
    if (fits) return letters.join("");
  }
}
