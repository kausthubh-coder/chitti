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
  | { t: "ul"; items: Inline[][]; checks?: (boolean | null)[] }
  | { t: "ol"; items: Inline[][]; start?: number }
  | { t: "table"; head: Inline[][]; align: Align[]; rows: Inline[][][] }
  | { t: "pre"; v: string; language?: string };

const INLINE =
  /(`[^`]+`|\*\*.+?\*\*|~~.+?~~|\[[^\]]+\]\((?:https?:\/\/|page:|\/api\/)(?:[^()\s]|\([^()\s]*\))+\)|https?:\/\/[^\s<>"`]+|\*[^*\s][^*]*\*)/g;

function bareUrl(raw: string) {
  let tail = raw.length;
  let unmatched = 0;
  for (const c of raw) unmatched += c === ")" ? 1 : c === "(" ? -1 : 0;
  while (tail > 0) {
    const c = raw[tail - 1]!;
    if (c === ")" && unmatched > 0) unmatched--;
    else if (!".,!?:;]}".includes(c)) break;
    tail--;
  }
  return raw.slice(0, tail);
}

export function inline(text: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > last) out.push({ t: "text", v: text.slice(last, m.index) });
    const s = m[0].startsWith("http") ? bareUrl(m[0]) : m[0];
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
const FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*(.*)$/;
const TABLE_RULE = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;

function cells(line: string): string[] {
  const row = line.trim();
  let cell = "";
  const parts: string[] = [];
  let separate = false;
  for (let i = row.startsWith("|") ? 1 : 0; i < row.length; i++) {
    const char = row[i]!;
    if (char === "\\" && row[i + 1] === "|") {
      cell += "|";
      i++;
    } else if (char === "`") {
      const end = row.indexOf("`", i + 1);
      if (end < 0) cell += char;
      else {
        cell += row.slice(i, end + 1);
        i = end;
      }
    } else if (char === "|") {
      parts.push(cell.trim());
      cell = "";
      separate = i === row.length - 1;
    } else cell += char;
  }
  if (!separate) parts.push(cell.trim());
  return parts;
}

function tableStart(line: string, rule: string) {
  if (!line.includes("|") || !TABLE_RULE.test(rule)) return false;
  const count = cells(line).length;
  return count === cells(rule).length && (count > 1 || line.trim().startsWith("|"));
}

function alignOf(cell: string): Align {
  const left = cell.startsWith(":");
  const right = cell.endsWith(":");
  return left && right ? "center" : right ? "right" : left ? "left" : null;
}

function startsBlock(lines: string[], i: number): boolean {
  const line = lines[i]!;
  return (
    FENCE.test(line) ||
    BULLET.test(line) ||
    NUMBER.test(line) ||
    HEADING.test(line) ||
    QUOTE.test(line) ||
    RULE.test(line) ||
    tableStart(line, lines[i + 1] ?? "")
  );
}

export function blocks(text: string): Block[] {
  const out: Block[] = [];
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const fence = FENCE.exec(line);
    if (fence) {
      const marker = fence[1]!;
      const language = /^[a-zA-Z0-9._+#-]{1,40}(?=\s|$)/.exec(fence[2]!)?.[0];
      const body: string[] = [];
      i++;
      while (i < lines.length) {
        const next = lines[i++]!;
        const closing = FENCE.exec(next);
        if (closing && closing[1]!.startsWith(marker) && !closing[2]!.trim()) break;
        body.push(next);
      }
      out.push({ t: "pre", v: body.join("\n"), ...(language ? { language } : {}) });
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
    if (tableStart(line, lines[i + 1] ?? "")) {
      const head = cells(line).map(inline);
      const align = cells(lines[i + 1]!).map(alignOf);
      i += 2;
      const rows: Inline[][][] = [];
      while (i < lines.length && lines[i]!.includes("|")) {
        const row = cells(lines[i]!);
        if (row.length !== head.length) break;
        rows.push(row.map(inline));
        i++;
      }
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
      const unordered = BULLET.test(line);
      const re = unordered ? BULLET : NUMBER;
      const items: Inline[][] = [];
      const checks: (boolean | null)[] = [];
      while (i < lines.length && re.test(lines[i]!)) {
        const text = re.exec(lines[i++]!)![1]!;
        const box = unordered ? /^\[([ xX])\]\s+(.+)$/.exec(text) : null;
        checks.push(box ? box[1] !== " " : null);
        items.push(inline(box?.[2] ?? text));
      }
      if (unordered) out.push({ t: "ul", items, ...(checks.some((value) => value !== null) ? { checks } : {}) });
      else {
        const start = Number.parseInt(line, 10);
        out.push({ t: "ol", items, ...(start !== 1 && Number.isSafeInteger(start) ? { start } : {}) });
      }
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

export function tableText(block: Extract<Block, { t: "table" }>): string {
  return [block.head, ...block.rows]
    .map((row) => row.map((cell) => plain(cell).replace(/[\t\r\n]+/g, " ")).join("\t"))
    .join("\n");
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

export function columnFloors(
  table: { head: Inline[][]; rows: Inline[][][] },
  size: { perChar: number; padding: number; max: number },
): number[] {
  return table.head.map((_, column) => {
    const words = [table.head, ...table.rows].flatMap((row) => plain(row[column] ?? []).split(/\s+/));
    const longest = Math.max(...words.map((word) => word.length));
    return Math.min(size.max, Math.ceil(longest * size.perChar + size.padding));
  });
}

export function plainLine(text: string): string {
  const line = text.split("\n").find((l) => l.trim()) ?? "";
  return plain(inline(line.replace(/^\s*(#{1,6}|>|[-*•]|\d+[.)])\s+/, ""))).trim();
}

export function plainMarkdown(text: string): string {
  return blocks(text)
    .flatMap((block) => {
      switch (block.t) {
        case "p":
        case "quote":
          return block.lines.map(plain);
        case "ul":
          return block.items.map((item, i) =>
            block.checks?.[i] == null ? plain(item) : (block.checks[i] ? "[x] " : "[ ] ") + plain(item),
          );
        case "ol":
          return block.items.map(plain);
        case "h":
          return [plain(block.c)];
        case "table":
          return [block.head, ...block.rows].map((row) => row.map(plain).join("\t"));
        case "pre":
          return [block.v];
        default:
          return [];
      }
    })
    .join("\n");
}
