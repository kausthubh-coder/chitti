export type Inline =
  | { t: "text"; v: string }
  | { t: "b"; c: Inline[] }
  | { t: "i"; c: Inline[] }
  | { t: "s"; c: Inline[] }
  | { t: "code"; v: string }
  | { t: "link"; v: string; href: string };

export type Align = "left" | "center" | "right" | null;

export type Block =
  | { t: "p"; lines: Inline[][] }
  | { t: "h"; level: 1 | 2 | 3; c: Inline[] }
  | { t: "quote"; lines: Inline[][] }
  | { t: "hr" }
  | { t: "ul"; items: Inline[][] }
  | { t: "ol"; items: Inline[][] }
  | { t: "table"; head: Inline[][]; align: Align[]; rows: Inline[][][] }
  | { t: "pre"; v: string };

const INLINE =
  /(`[^`]+`|\*\*.+?\*\*|~~.+?~~|\[[^\]]+\]\((?:https?:\/\/|page:|\/api\/)[^)\s]+\)|https?:\/\/[^\s)]+|\*[^*\s][^*]*\*)/g;

export function inline(text: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > last) out.push({ t: "text", v: text.slice(last, m.index) });
    const s = m[0];
    if (s.startsWith("**")) out.push({ t: "b", c: inline(s.slice(2, -2)) });
    else if (s.startsWith("~~")) out.push({ t: "s", c: inline(s.slice(2, -2)) });
    else if (s.startsWith("`")) out.push({ t: "code", v: s.slice(1, -1) });
    else if (s.startsWith("[")) {
      const close = s.indexOf("](");
      out.push({ t: "link", v: s.slice(1, close), href: s.slice(close + 2, -1) });
    } else if (s.startsWith("http")) out.push({ t: "link", v: s.replace(/^https?:\/\/(www\.)?/, ""), href: s });
    else out.push({ t: "i", c: inline(s.slice(1, -1)) });
    last = m.index + s.length;
  }
  if (last < text.length) out.push({ t: "text", v: text.slice(last) });
  return out;
}

export function pageOf(href: string): string | null {
  const raw = /^page:([\w\-./ %]+)$/.exec(href)?.[1];
  if (!raw) return null;
  let path: string;
  try {
    path = decodeURIComponent(raw);
  } catch {
    return null;
  }
  const parts = path.split("/");
  return parts.some((p) => !p || p === ".." || p.startsWith(".")) ? null : path;
}

const BULLET = /^\s*[-*•]\s+(.*)$/;
const NUMBER = /^\s*\d+[.)]\s+(.*)$/;
const HEADING = /^(#{1,6})\s+(.*)$/;
const QUOTE = /^\s*>\s?(.*)$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_RULE = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;

function cells(line: string): string[] {
  return line
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((c) => c.trim());
}

function alignOf(cell: string): Align {
  const left = cell.startsWith(":");
  const right = cell.endsWith(":");
  return left && right ? "center" : right ? "right" : left ? "left" : null;
}

function startsBlock(lines: string[], i: number): boolean {
  const line = lines[i]!;
  return (
    line.startsWith("```") ||
    BULLET.test(line) ||
    NUMBER.test(line) ||
    HEADING.test(line) ||
    QUOTE.test(line) ||
    RULE.test(line) ||
    (TABLE_ROW.test(line) && TABLE_RULE.test(lines[i + 1] ?? ""))
  );
}

export function blocks(text: string): Block[] {
  const out: Block[] = [];
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.startsWith("```")) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.startsWith("```")) body.push(lines[i++]!);
      i++;
      out.push({ t: "pre", v: body.join("\n") });
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    if (RULE.test(line) && !BULLET.test(line)) {
      out.push({ t: "hr" });
      i++;
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      out.push({ t: "h", level: Math.min(heading[1]!.length, 3) as 1 | 2 | 3, c: inline(heading[2]!) });
      i++;
      continue;
    }
    if (TABLE_ROW.test(line) && TABLE_RULE.test(lines[i + 1] ?? "")) {
      const head = cells(line).map(inline);
      const align = cells(lines[i + 1]!).map(alignOf);
      i += 2;
      const rows: Inline[][][] = [];
      while (i < lines.length && TABLE_ROW.test(lines[i]!)) rows.push(cells(lines[i++]!).map(inline));
      out.push({ t: "table", head, align, rows });
      continue;
    }
    if (QUOTE.test(line)) {
      const quoted: Inline[][] = [];
      while (i < lines.length && QUOTE.test(lines[i]!)) quoted.push(inline(QUOTE.exec(lines[i++]!)![1]!));
      out.push({ t: "quote", lines: quoted });
      continue;
    }
    if (BULLET.test(line) || NUMBER.test(line)) {
      const re = BULLET.test(line) ? BULLET : NUMBER;
      const items: Inline[][] = [];
      while (i < lines.length && re.test(lines[i]!)) items.push(inline(re.exec(lines[i++]!)![1]!));
      out.push({ t: re === BULLET ? "ul" : "ol", items });
      continue;
    }
    const para: Inline[][] = [];
    while (i < lines.length && lines[i]!.trim() && !startsBlock(lines, i)) para.push(inline(lines[i++]!));
    out.push({ t: "p", lines: para });
  }
  return out;
}

function plain(parts: Inline[]): string {
  return parts.map((p) => (p.t === "b" || p.t === "i" || p.t === "s" ? plain(p.c) : p.v)).join("");
}

export function columnWidths(
  table: { head: Inline[][]; rows: Inline[][][] },
  size: { perChar: number; padding: number; min: number; max: number },
): number[] {
  return table.head.map((_, column) => {
    const chars = Math.max(...[table.head, ...table.rows].map((row) => plain(row[column] ?? []).length));
    return Math.min(size.max, Math.max(size.min, Math.ceil(chars * size.perChar + size.padding)));
  });
}

export function plainLine(text: string): string {
  const line = text.split("\n").find((l) => l.trim()) ?? "";
  return plain(inline(line.replace(/^\s*(#{1,6}|>|[-*•]|\d+[.)])\s+/, ""))).trim();
}
