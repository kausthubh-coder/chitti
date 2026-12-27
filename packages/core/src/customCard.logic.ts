import type { CustomBlock, CustomPart, CustomRow } from "./protocol.ts";

type Column = CustomRow["columns"][number];

const PHONE = 298;
const PANEL = 24;
const CHEVRON = 28;
const GAP = 12;
const PICTURE = 48;
const ICON = 24;
const LINES_BESIDE = 4;
const MOST_LETTERS = 900;
const LETTER = { big: 20, title: 9.2, body: 7.6, small: 7.1 } as const;
const BADGE = { letter: 7.4, padding: 18 };

const small = (part: CustomPart) =>
  part.type === "icon" || part.type === "badge" || (part.type === "picture" && part.shape !== "wide");

export function columnWidths(row: CustomRow): ("fill" | "hug")[] {
  if (row.columns.length === 1 || row.columns.every((column) => column.align === "center"))
    return row.columns.map(() => "fill");
  const widths = row.columns.map((column): "fill" | "hug" =>
    column.align === "end" || column.parts.every(small) ? "hug" : "fill",
  );
  return widths.includes("fill") ? widths : widths.map((width, i) => (i === 0 ? "fill" : width));
}

const opening = ({ align, parts: [first] }: Column) =>
  `${align} ${first!.type} ${first!.type === "text" ? first!.size : ""}`;

export const startsAtTop = (row: CustomRow): boolean[] =>
  row.columns.map((column) => row.columns.some((other) => other !== column && opening(other) === opening(column)));

function needs(part: CustomPart): number {
  switch (part.type) {
    case "text":
      return part.text.length * LETTER[part.size];
    case "badge":
      return part.text.length * BADGE.letter + BADGE.padding;
    case "icon":
      return ICON;
    case "picture":
      return PICTURE;
    case "meter":
      return (part.label.length + part.text.length) * LETTER.small + GAP;
    case "trend":
      return part.label.length * LETTER.small;
  }
}

const widest = (column: Column) => Math.max(...column.parts.map(needs));

function roomFor(row: CustomRow): number[] {
  const room = PHONE - (row.style === "panel" ? PANEL : 0) - (row.url ? CHEVRON : 0) - GAP * (row.columns.length - 1);
  const widths = columnWidths(row);
  const hugged = row.columns.map((column, i) => (widths[i] === "hug" ? widest(column) : 0));
  const left = room - hugged.reduce((sum, width) => sum + width, 0);
  const fills = widths.filter((width) => width === "fill").length;
  return widths.map((width, i) => (width === "hug" ? hugged[i]! : left / fills));
}

const quoted = (text: string) => `"${text.length > 40 ? `${text.slice(0, 40)}…` : text}"`;

function partProblem(part: CustomPart, room: number, alone: boolean): string | null {
  if (part.type === "badge" && needs(part) > room) return `The badge ${quoted(part.text)} doesn't fit its column.`;
  if (part.type === "meter" && needs(part) > room)
    return `The meter ${quoted(part.label)} is too narrow for its words. Give it a row of its own or shorten them.`;
  if (part.type === "trend" && (room < 96 || needs(part) > room * 2))
    return `The trend ${quoted(part.label)} is too narrow to read. Give it a row of its own.`;
  if (part.type === "picture" && part.shape === "wide" && room < 120)
    return `The wide picture ${quoted(part.alt)} is too small in that column. Make it square or give it its own row.`;
  if (part.type !== "text") return null;
  if (part.size === "big" && needs(part) > room)
    return `${quoted(part.text)} is too long to be big. Keep big to a few characters, or make it a title.`;
  const word = Math.max(...part.text.split(/[\s/-]+/).map((each) => each.length)) * LETTER[part.size];
  if (!alone && word > room)
    return `A word in ${quoted(part.text)} would break in the middle. Use fewer columns or shorter words.`;
  if (!alone && needs(part) > room * LINES_BESIDE)
    return `${quoted(part.text)} would run past ${LINES_BESIDE} lines beside the other columns. Shorten it or give it its own row.`;
  return null;
}

export function customProblem(block: CustomBlock): string | null {
  const biggest = block.rows.filter((row) =>
    row.columns.some((column) => column.parts.some((part) => part.type === "text" && part.size === "big")),
  );
  if (biggest.length > 1) return "Only one row can have big text, so he knows where to look first.";
  if (block.rows.filter((row) => row.style === "panel").length > 1)
    return "Only one row can be a panel. Use divided rows for a list.";
  let letters = 0;
  for (const [i, row] of block.rows.entries()) {
    const at = `Custom row ${i + 1}: `;
    const room = roomFor(row);
    if (Math.min(...room) < ICON)
      return `${at}the columns don't fit side by side on his phone. Use fewer columns or shorter words.`;
    for (const [c, column] of row.columns.entries())
      for (const part of column.parts) {
        const problem = partProblem(part, room[c]!, row.columns.length === 1);
        if (problem) return at + problem;
        if ("text" in part) letters += part.text.length;
      }
  }
  if (letters > MOST_LETTERS)
    return `That is ${letters} characters, too much to read on a card. Keep it under ${MOST_LETTERS}, or make a page with save_page.`;
  if (!letters) return "A custom block needs words, not only pictures.";
  return null;
}

function partText(part: CustomPart): string {
  switch (part.type) {
    case "text":
    case "badge":
      return part.text;
    case "icon":
      return "";
    case "picture":
      return `[Image: ${part.alt}]`;
    case "meter":
      return `${part.label}: ${part.text}`;
    case "trend":
      return `${part.label}: ${part.values[0]} to ${part.values.at(-1)}`;
  }
}

export const rowText = (row: CustomRow): string =>
  row.columns
    .map((column) => column.parts.map(partText).filter(Boolean).join(", "))
    .filter(Boolean)
    .join(" · ");

export const customText = (block: CustomBlock): string =>
  block.rows.map((row) => [rowText(row), row.url].filter(Boolean).join(" ")).join("\n\n");

export const customUrls = (block: CustomBlock): string[] =>
  block.rows.flatMap((row) => [
    ...(row.url ? [row.url] : []),
    ...row.columns.flatMap((column) => column.parts.flatMap((part) => (part.type === "picture" ? [part.url] : []))),
  ]);

export function trendPoints(values: readonly number[], width: number, height: number): [x: number, y: number][] {
  const low = Math.min(...values);
  const span = Math.max(...values) - low;
  return values.map((value, i) => [
    (i / (values.length - 1)) * width,
    span ? height - ((value - low) / span) * height : height / 2,
  ]);
}
