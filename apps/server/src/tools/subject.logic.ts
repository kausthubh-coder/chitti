import { looksSecret } from "@chitti/core/phone.logic";
import { SUBJECT_MAX } from "@chitti/core/protocol";
import { looksLikeKey } from "../cto/cto.logic.ts";

const CHECKED = 500;

const PRIVATE_SHAPES = [
  /@/,
  /:\/\/|\bwww\./i,
  /\d(?:[\s().+-]*\d){9,}/,
  /(?<!\d)\d{3}[ -]?\d{3}(?!\d)/,
  /[A-Za-z0-9+/=]{24,}/,
];

export function safeName(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const name = value.slice(0, CHECKED).replace(/\s+/g, " ").replace(/\p{C}/gu, "").trim();
  if (!/\p{L}/u.test(name) || looksSecret(name) || looksLikeKey(name)) return undefined;
  if (PRIVATE_SHAPES.some((shape) => shape.test(name))) return undefined;
  return name.length > SUBJECT_MAX ? `${name.slice(0, SUBJECT_MAX - 1).trimEnd()}…` : name;
}

export const counted = (items: unknown, thing: string): string | undefined =>
  Array.isArray(items) ? `${items.length} ${thing}${items.length === 1 ? "" : "s"}` : undefined;
