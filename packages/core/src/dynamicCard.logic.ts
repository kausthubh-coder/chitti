import { pageOf } from "./markdown.logic.ts";
import { type CardBlock, type CardValues, ConnectionLinkPath, type DynamicCard } from "./protocol.ts";

export type CardField = Extract<
  CardBlock,
  {
    type:
      | "choice"
      | "text_input"
      | "number_input"
      | "date_input"
      | "rating"
      | "toggle"
      | "ranked_choice"
      | "time_input"
      | "date_range";
  }
>;

export type CardDisplay = Exclude<CardBlock, CardField>;

export type CardDraft = Record<string, string | number | boolean | string[]>;

const FIELD_TYPES: ReadonlySet<CardBlock["type"]> = new Set([
  "choice",
  "text_input",
  "number_input",
  "date_input",
  "rating",
  "toggle",
  "ranked_choice",
  "time_input",
  "date_range",
]);

const PICKED_FIELDS: ReadonlySet<CardBlock["type"]> = new Set(["choice", "toggle", "rating", "ranked_choice"]);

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
    if (!PICKED_FIELDS.has(field.type) && SECRET_LABEL.test(field.label))
      return `"${field.label}" looks like a secret. Passwords and codes go through sign_in, never a card.`;
    if (
      (field.type === "choice" || field.type === "ranked_choice") &&
      new Set(field.options.map((o) => o.label)).size !== field.options.length
    )
      return `"${field.label}" has two options with the same label.`;
    if (
      (field.type === "number_input" || field.type === "time_input" || field.type === "date_range") &&
      field.min !== undefined &&
      field.max !== undefined &&
      field.min > field.max
    )
      return `"${field.label}" has a min above its max.`;
    if (field.type === "date_range" && [field.min, field.max].some((d) => d !== undefined && !isRealDate(d)))
      return `"${field.label}" has a min or max that isn't a real date.`;
    if (field.type === "time_input" && timeChoices(field).length === 0)
      return `"${field.label}" has no time between its min and max.`;
  }
  for (const block of card.blocks) {
    if (block.type === "table" && block.rows.some((row) => row.length !== block.columns.length))
      return "Each table row needs one cell per column.";
    if (block.type === "changes")
      for (const change of block.items) {
        if (!change.before.trim() && !change.after.trim()) return `"${change.label}" needs a before or an after.`;
        if (change.before.trim() === change.after.trim()) return `"${change.label}" shows no change.`;
      }
  }
  for (const url of card.blocks.flatMap((b) =>
    b.type === "image"
      ? [b.url]
      : b.type === "links"
        ? b.links.map((l) => l.url)
        : b.type === "findings"
          ? b.items.flatMap((f) => f.sources.map((source) => source.url))
          : [],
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
    case "ranked_choice":
      return typeof value === "string" && field.options.some((o) => o.label === value)
        ? null
        : `${name} needs one of its options.`;
    case "time_input":
      if (typeof value !== "string" || !TIME.test(value)) return `${name} needs a time.`;
      if (field.min !== undefined && value < field.min) return `${name} can't be before ${timeText(field.min)}.`;
      if (field.max !== undefined && value > field.max) return `${name} can't be after ${timeText(field.max)}.`;
      return minutesOf(value) % field.step === 0 ? null : `${name} needs a time on the ${field.step}-minute mark.`;
    case "date_range": {
      if (!Array.isArray(value) || value.length !== 2 || !value.every(isRealDate))
        return `${name} needs a start and an end date.`;
      const [start, end] = value as [string, string];
      if (start > end) return `${name} ends before it starts.`;
      if (field.min !== undefined && start < field.min) return `${name} can't start before ${dateText(field.min)}.`;
      if (field.max !== undefined && end > field.max) return `${name} can't end after ${dateText(field.max)}.`;
      if (field.max_length !== undefined && rangeLength(start, end, field.count) > field.max_length)
        return `${name} can be at most ${countText(field.max_length, field.count)}.`;
      if (field.count === "nights" && start === end) return `${name} needs at least one night.`;
      return null;
    }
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

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

const timeOf = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

export function timeText(time: string): string {
  const minutes = minutesOf(time);
  const hour = Math.floor(minutes / 60);
  const twelve = hour % 12 === 0 ? 12 : hour % 12;
  return `${twelve}:${String(minutes % 60).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
}

export function timeChoices(field: Extract<CardField, { type: "time_input" }>): string[] {
  const first = field.min ? minutesOf(field.min) : 0;
  const last = field.max ? minutesOf(field.max) : 24 * 60 - 1;
  const start = Math.ceil(first / field.step) * field.step;
  const times: string[] = [];
  for (let m = start; m <= last; m += field.step) times.push(timeOf(m));
  return times;
}

export function timeGroups(times: readonly string[]): { hour: string; times: string[] }[] {
  const groups: { hour: string; times: string[] }[] = [];
  for (const time of times) {
    const hour = timeText(time).replace(/:\d\d /, " ");
    const last = groups.at(-1);
    if (last?.hour === hour) last.times.push(time);
    else groups.push({ hour, times: [time] });
  }
  return groups;
}

const dayNumber = (iso: string) => {
  const [year, month, day] = iso.split("-").map(Number);
  return Math.round(Date.UTC(year!, month! - 1, day!) / 86_400_000);
};

export const rangeLength = (start: string, end: string, count: "days" | "nights") =>
  dayNumber(end) - dayNumber(start) + (count === "days" ? 1 : 0);

const countText = (n: number, count: "days" | "nights") =>
  `${n} ${count === "days" ? (n === 1 ? "day" : "days") : n === 1 ? "night" : "nights"}`;

export function rangeText(start: string, end: string, count: "days" | "nights"): string {
  return `${dateText(start)} to ${dateText(end)} (${countText(rangeLength(start, end, count), count)})`;
}

export function pickRangeDay(range: readonly string[], iso: string): string[] {
  const [start, end] = range;
  if (!start || end) return [iso];
  return iso < start ? [iso] : [start, iso];
}

export type RangeMark = "start" | "end" | "between" | null;

export function rangeMark(range: readonly string[], iso: string): RangeMark {
  const [start, end] = range;
  if (iso === start) return "start";
  if (iso === end) return "end";
  return start && end && iso > start && iso < end ? "between" : null;
}

export const isOutside = (iso: string, min?: string, max?: string) =>
  (min !== undefined && iso < min) || (max !== undefined && iso > max);

export function checklistCount(items: readonly { state: string }[]): { done: number; total: number } {
  const counted = items.filter((i) => i.state !== "skipped");
  return { done: counted.filter((i) => i.state === "done").length, total: counted.length };
}

export function timelineGroups<T extends { day?: string }>(items: readonly T[]): { day: string | null; items: T[] }[] {
  const groups: { day: string | null; items: T[] }[] = [];
  for (const item of items) {
    const last = groups.at(-1);
    if (last && (!item.day || item.day === last.day)) last.items.push(item);
    else groups.push({ day: item.day ?? null, items: [item] });
  }
  return groups;
}

export function sourceHost(url: string): string {
  if (url.startsWith("page:")) return "Your folder";
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

const TIMELINE_STATE = { done: "done", now: "now", next: "", cancelled: "cancelled" } as const;
const CHECK_STATE = { done: "[x]", doing: "[~]", todo: "[ ]", blocked: "[!]", skipped: "[-]" } as const;

export function blockText(block: CardDisplay): string {
  switch (block.type) {
    case "text":
      return block.text;
    case "facts":
      return block.rows.map((r) => `${r.label}: ${r.value}`).join("\n");
    case "table":
      return [block.columns, ...block.rows].map((row) => row.join(" | ")).join("\n");
    case "stats":
      return block.items.map((s) => `${s.label}: ${s.value}${s.note ? ` (${s.note})` : ""}`).join("\n");
    case "bars":
      return block.items.map((b) => `${b.label}: ${b.text ?? b.value}`).join("\n");
    case "image":
      return `[Image: ${block.alt}]`;
    case "links":
      return block.links.map((l) => `${l.label}: ${l.url}`).join("\n");
    case "timeline":
      return timelineGroups(block.items)
        .flatMap((g) => [
          ...(g.day ? [g.day] : []),
          ...g.items.map((i) => {
            const state = TIMELINE_STATE[i.state];
            return `${i.when} ${i.title}${i.note ? ` - ${i.note}` : ""}${state ? ` (${state})` : ""}`;
          }),
        ])
        .join("\n");
    case "checklist": {
      const { done, total } = checklistCount(block.items);
      return [
        `${done} of ${total} done`,
        ...block.items.map((i) => `${CHECK_STATE[i.state]} ${i.label}${i.note ? ` - ${i.note}` : ""}`),
      ].join("\n");
    }
    case "findings":
      return block.items
        .map(
          (f) =>
            `- ${f.claim}${f.confidence ? ` (${f.confidence} confidence)` : ""}${f.detail ? `\n  ${f.detail}` : ""}\n  Sources: ${f.sources
              .map((s) => `${s.label} <${s.url}>`)
              .join("; ")}`,
        )
        .join("\n");
    case "changes":
      return block.items
        .map((c) => {
          const what = !c.before.trim()
            ? `added ${c.after}`
            : !c.after.trim()
              ? `removed ${c.before}`
              : `${c.before} -> ${c.after}`;
          return `${c.label}: ${what}${c.note ? ` (${c.note})` : ""}`;
        })
        .join("\n");
  }
}

export function cardText(card: DynamicCard, values?: CardValues): string {
  const parts = [card.title];
  for (const block of card.blocks) {
    if (!isField(block)) parts.push(blockText(block));
    else if (!values) parts.push(`${block.label}: (waiting for an answer)`);
  }
  if (values) parts.push(...answerLines(card, values).map((l) => `${l.label}: ${l.text}`));
  return parts.join("\n\n");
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
    else if (field.type === "date_range" && Array.isArray(raw) && !raw.length) continue;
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
  if (Array.isArray(value) && field.type !== "date_range") return value.join(", ");
  if (field.type === "toggle") return value ? "Yes" : "No";
  if (field.type === "rating") return `${value} of ${field.max}`;
  if (field.type === "number_input" && field.unit) return `${value} ${field.unit}`;
  if (field.type === "date_input") return dateText(String(value));
  if (field.type === "time_input" && typeof value === "string" && TIME.test(value)) return timeText(value);
  if (field.type === "date_range" && Array.isArray(value) && value.length === 2 && value.every(isRealDate))
    return rangeText(value[0]!, value[1]!, field.count);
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
