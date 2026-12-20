import { pageOf } from "./markdown.logic.ts";
import { type CardBlock, type CardValues, ConnectionLinkPath, type DynamicCard } from "./protocol.ts";

export type CardField = Extract<
  CardBlock,
  { type: "choice" | "text_input" | "number_input" | "date_input" | "rating" | "toggle" }
>;

export type CardDraft = Record<string, string | number | boolean | string[]>;

const FIELD_TYPES: ReadonlySet<CardBlock["type"]> = new Set([
  "choice",
  "text_input",
  "number_input",
  "date_input",
  "rating",
  "toggle",
]);

export const isField = (block: CardBlock): block is CardField => FIELD_TYPES.has(block.type);

export const fieldsOf = (card: DynamicCard): CardField[] => card.blocks.filter(isField);

export const hasFields = (card: DynamicCard): boolean => card.blocks.some(isField);

export const asksToReconnect = (card: DynamicCard): boolean =>
  card.blocks.some(
    (block) => block.type === "links" && block.links.some((link) => link.url.startsWith("/api/connections/reconnect/")),
  );

const SECRET_LABEL =
  /pass(word|code|phrase)|one[- ]time|\botp\b|\b2fa\b|\bpin\b|(verification|security|auth\w*|login|sign[- ]?in|sms) code|cvv|cvc|card number|\bssn\b|social security/i;

export function cardProblem(card: DynamicCard): string | null {
  const fields = fieldsOf(card);
  const ids = fields.map((f) => f.id);
  if (new Set(ids).size !== ids.length) return "Each answer block needs its own id.";
  if (card.presentation === "steps" && fields.length < 2) return "Use steps for at least two answer blocks.";
  if (fields.length > 8) return "A card can ask at most 8 things.";
  for (const field of fields) {
    if (field.type !== "choice" && field.type !== "toggle" && field.type !== "rating" && SECRET_LABEL.test(field.label))
      return `"${field.label}" looks like a secret. Passwords and codes go through sign_in, never a card.`;
    if (field.type === "choice" && new Set(field.options.map((o) => o.label)).size !== field.options.length)
      return `"${field.label}" has two options with the same label.`;
    if (field.type === "number_input" && field.min !== undefined && field.max !== undefined && field.min > field.max)
      return `"${field.label}" has a min above its max.`;
  }
  for (const block of card.blocks)
    if (block.type === "table" && block.rows.some((row) => row.length !== block.columns.length))
      return "Each table row needs one cell per column.";
  for (const url of card.blocks.flatMap((b) =>
    b.type === "image" ? [b.url] : b.type === "links" ? b.links.map((l) => l.url) : [],
  ))
    if (url.startsWith("page:") && !pageOf(url)) return `"${url}" isn't a file in your folder.`;
  return null;
}

const isRealDate = (text: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
};

const isBlank = (value: CardValues[string] | undefined) =>
  value === undefined || (typeof value === "string" && !value.trim()) || (Array.isArray(value) && value.length === 0);

function fieldProblem(field: CardField, value: CardValues[string]): string | null {
  const name = `"${field.label}"`;
  switch (field.type) {
    case "choice": {
      const labels = new Set(field.options.map((o) => o.label));
      const picks = field.multiple ? value : [value];
      if (!Array.isArray(picks) || !picks.every((p) => typeof p === "string" && labels.has(p)))
        return `${name} needs one of its options.`;
      return new Set(picks).size === picks.length ? null : `${name} has the same option twice.`;
    }
    case "text_input":
      return typeof value === "string" ? null : `${name} needs text.`;
    case "number_input":
      if (typeof value !== "number" || !Number.isFinite(value)) return `${name} needs a number.`;
      if (field.min !== undefined && value < field.min) return `${name} can't be under ${field.min}.`;
      if (field.max !== undefined && value > field.max) return `${name} can't be over ${field.max}.`;
      return null;
    case "date_input":
      return typeof value === "string" && isRealDate(value) ? null : `${name} needs a date.`;
    case "rating":
      return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= field.max
        ? null
        : `${name} needs a number from 1 to ${field.max}.`;
    case "toggle":
      return typeof value === "boolean" ? null : `${name} needs a yes or no.`;
  }
}

export function promptStep(card: DynamicCard, step: number) {
  const fields = fieldsOf(card);
  if (card.presentation !== "steps" || fields.length < 2) return null;
  const index = Math.max(0, Math.min(step, fields.length));
  return { index, total: fields.length, field: fields[index] ?? null, review: index === fields.length };
}

export function stepProblem(field: CardField, values: CardValues) {
  const value = Object.hasOwn(values, field.id) ? values[field.id] : undefined;
  if (isBlank(value)) return field.required ? `"${field.label}" needs an answer.` : null;
  return fieldProblem(field, value!);
}

export function answerProblem(card: DynamicCard, values: CardValues): string | null {
  const fields = fieldsOf(card);
  const ids = new Set(fields.map((f) => f.id));
  if (Object.keys(values).some((id) => !ids.has(id))) return "That answer does not belong to this card.";
  for (const field of fields) {
    const problem = stepProblem(field, values);
    if (problem) return problem;
  }
  return null;
}

export function valuesFromDraft(card: DynamicCard, draft: CardDraft): CardValues {
  const values: CardValues = {};
  for (const field of fieldsOf(card)) {
    const raw = Object.hasOwn(draft, field.id) ? draft[field.id] : undefined;
    if (field.type === "toggle") values[field.id] = raw === true;
    else if (raw === undefined) continue;
    else if (field.type === "choice" && field.multiple && Array.isArray(raw)) {
      if (!raw.length) continue;
      const order = field.options.map((o) => o.label);
      values[field.id] = [...raw].sort((a, b) => order.indexOf(a) - order.indexOf(b));
    } else if (field.type === "choice") values[field.id] = raw;
    else if (typeof raw === "string" && !raw.trim()) continue;
    else if (field.type === "number_input" && typeof raw === "string") values[field.id] = Number(raw.trim());
    else values[field.id] = typeof raw === "string" ? raw.trim() : raw;
  }
  return values;
}

export function typedAnswers(card: DynamicCard, values: CardValues): string[] {
  return fieldsOf(card).flatMap((f) => {
    const value = Object.hasOwn(values, f.id) ? values[f.id] : undefined;
    if (f.type !== "text_input" && f.type !== "number_input") return [];
    return value === undefined ? [] : [String(value)];
  });
}

function dateText(iso: string): string {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(year!, month! - 1, day!).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function answerText(field: CardField, value: CardValues[string] | undefined): string {
  if (isBlank(value)) return "(left blank)";
  if (Array.isArray(value)) return value.join(", ");
  if (field.type === "toggle") return value ? "Yes" : "No";
  if (field.type === "rating") return `${value} of ${field.max}`;
  if (field.type === "number_input" && field.unit) return `${value} ${field.unit}`;
  if (field.type === "date_input") return dateText(String(value));
  return String(value);
}

export type AnswerLine = { id: string; label: string; text: string; blank: boolean };

export function answerLines(card: DynamicCard, values: CardValues): AnswerLine[] {
  return fieldsOf(card).map((f) => ({
    id: f.id,
    label: f.label,
    text: answerText(f, Object.hasOwn(values, f.id) ? values[f.id] : undefined),
    blank: !Object.hasOwn(values, f.id) || isBlank(values[f.id]),
  }));
}

export function assetPath(botId: string, url: string): string | null {
  if (/^https?:\/\//i.test(url) || ConnectionLinkPath.test(url)) return url;
  const page = pageOf(url);
  return page ? `/api/bots/${botId}/page/${encodeURI(page)}` : null;
}

const NUMERIC_CELL = /^[-+]?[$€£₹]?\d[\d,.]*\s?(%|[kKmMbB]|USD|EUR)?$/;

export const numericColumns = (rows: readonly (readonly string[])[], columns: number): boolean[] =>
  Array.from({ length: columns }, (_, i) => rows.every((row) => NUMERIC_CELL.test(row[i]?.trim() ?? "")));

export const barWidths = (items: readonly { value: number }[]): number[] => {
  const top = Math.max(...items.map((i) => i.value), 0);
  return items.map((i) => (top > 0 ? i.value / top : 0));
};

export const optionLetter = (index: number) => "ABCDEFGHIJKL"[index] ?? "";

export type MonthCell = { iso: string; day: number } | null;

export function monthGrid(year: number, month: number): MonthCell[] {
  const lead = new Date(year, month, 1).getDay();
  const days = new Date(year, month + 1, 0).getDate();
  const pad = (n: number) => String(n).padStart(2, "0");
  return [
    ...Array.from({ length: lead }, () => null),
    ...Array.from({ length: days }, (_, i) => ({
      iso: `${year}-${pad(month + 1)}-${pad(i + 1)}`,
      day: i + 1,
    })),
  ];
}
