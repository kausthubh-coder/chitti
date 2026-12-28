import { clip } from "./clip.logic.ts";
import { browserError, type Line, stale, type View } from "./document.ts";

export interface SnapshotOptions {
  mode?: "full" | "interactive" | undefined;
  within?: string | undefined;
  after?: string | undefined;
  maxBytes?: number | undefined;
}

const bytes = (text: string) => Buffer.byteLength(text);

export function address(url: string) {
  const parsed = URL.parse(url);
  if (!parsed) return "unknown";
  if (!/^https?:$/.test(parsed.protocol)) return parsed.protocol === "about:" ? url : parsed.protocol;
  return clip(parsed.href, 300);
}

export function marked(lines: Array<string>, prefix = "") {
  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(4))).toString("hex");
  return `${prefix}<page ${nonce}>\n${lines.join("\n")}\n</page ${nonce}>`;
}

const bare = new Set("dialog alertdialog frame navigation scrollable table grid row".split(" "));
const never = new Set("main list listitem rowgroup document application paragraph".split(" "));
const aside = new Set("navigation banner complementary contentinfo".split(" "));
const prose = new Set("text img".split(" "));

interface Shown {
  ref: string;
  text: string;
  depth: number;
  joined: boolean;
  cut?: boolean;
}
export interface Rendered {
  lines: Array<string>;
  whole: boolean;
  same?: boolean;
}
export const wholePage = "All text and controls on this page:";

function show(line: Line) {
  const label = line.name && JSON.stringify(clip(line.name, line.role === "text" ? 400 : 160));
  if (line.role === "text") return label;
  return [line.ref, line.role, label, ...line.states].filter(Boolean).join(" ");
}

export function inside(lines: Array<Line>, at: number) {
  let end = at + 1;
  while (end < lines.length && lines[end]!.depth > lines[at]!.depth) end++;
  return end;
}

function menu(lines: Array<Line>) {
  const links = lines.filter((line) => line.role === "link");
  if (links.length < 5 || links.some((link) => link.states.length)) return;
  if (lines.some((line) => line.operable && line.role !== "link")) return;
  const names = links.map((link) => clip(link.name, 40));
  const shown = names.slice(0, 20);
  return {
    text: `links ${JSON.stringify(shown.join(" | "))}${names.length > 20 ? ` and ${names.length - 20} more` : ""}`,
    cut: names.length > 20,
  };
}

function render(view: View, options: SnapshotOptions, collapse = false): Shown[] {
  const { lines } = view;
  const start = options.within ? lines.findIndex((line) => line.ref === options.within) : 0;
  if (start < 0) throw browserError(stale);
  const last = options.within ? inside(lines, start) : lines.length;
  const out: Shown[] = [];
  const parents: { depth: number; shown: boolean }[] = [];
  let joined = false;
  for (let i = start; i < last; i++) {
    const line = lines[i]!;
    while (parents.length && parents.at(-1)!.depth >= line.depth) parents.pop();
    const depth = parents.filter((parent) => parent.shown).length;
    joined &&= line.joined;
    if (!options.mode && line.role === "navigation" && line.ref !== options.within) {
      const end = inside(lines, i);
      const names = menu(lines.slice(i + 1, end));
      if (names) {
        out.push({
          ref: line.ref,
          text: `${show(line)} ${names.text}`,
          depth,
          joined: false,
          cut: names.cut,
        });
        i = end - 1;
        continue;
      }
    }
    if (collapse && i > start && aside.has(line.role)) {
      const end = inside(lines, i);
      const controls = lines.slice(i, end).filter((inner) => inner.operable).length;
      if (controls)
        out.push({
          ref: line.ref,
          text: `${show(line)} · ${controls} controls, open with within`,
          depth,
          joined: false,
        });
      i = end - 1;
      continue;
    }
    const shown =
      line.ref === options.within ||
      !(
        never.has(line.role) ||
        (!line.operable && !line.name && !line.states.length && !bare.has(line.role)) ||
        (options.mode === "interactive" && prose.has(line.role))
      );
    parents.push({ depth: line.depth, shown: shown && !prose.has(line.role) });
    if (!shown) continue;
    out.push({ ref: line.ref, text: show(line), depth, joined: joined && line.joined });
    joined = true;
  }
  return out;
}

const lineWidth = 200;
function fold(items: Array<Shown & { mark?: string }>) {
  const base = Math.min(...items.map((item) => item.depth));
  const lines: { text: string; mark: string; last: string }[] = [];
  for (const { text, depth, joined, mark = "", ref } of items) {
    const line = lines.at(-1);
    if (line && joined && line.mark === mark && line.text.length + text.length < lineWidth) {
      line.text += " · " + text;
      line.last = ref;
    } else lines.push({ text: mark + "  ".repeat(Math.min(depth - base, 12)) + text, mark, last: ref });
  }
  return lines;
}
const size = (lines: Array<{ text: string }>) => lines.reduce((total, line) => total + bytes(line.text) + 1, 0);

const roomy = 4000;
export function visible(view: View, options: SnapshotOptions = {}): Rendered {
  const limit = options.maxBytes ?? 6000;
  let items = render(view, options);
  let note = "";
  let chosen = options;
  let whole = !view.limited && !options.within && !options.after;
  if (!options.mode && size(items) > Math.min(roomy, limit)) {
    chosen = { ...options, mode: "interactive" };
    items = render(view, chosen);
    note = "Text left out. Use browser_read, browser_find or mode full.";
  }
  if (!options.within && size(items) > limit) {
    items = render(view, chosen, true);
    whole = false;
  }
  if (options.after) {
    const at = items.findIndex((item) => item.ref === options.after);
    if (at < 0) throw browserError(stale);
    items = items.slice(at + 1);
  }
  const lines = fold(items);
  const kept: string[] = [];
  let left = limit;
  for (const [i, line] of lines.entries()) {
    left -= bytes(line.text) + 1;
    if (left < 0 && kept.length) {
      kept.push(`… ${lines.length - i} more lines. Continue with after=${lines[i - 1]!.last}, or use find.`);
      whole = false;
      break;
    }
    kept.push(line.text);
  }
  if (note) kept.push(note);
  if (view.limited) kept.push("Part of this page could not be read.");
  whole &&= chosen.mode !== "interactive" && !items.some((item) => item.cut);
  return { lines: kept, whole };
}

const essence = (text: string) => text.replace(/ focused\b/, "").replace(/ options ".*"$/, "");

export function changes(before: View | undefined, after: View, maxBytes: number): Rendered {
  const fresh = () => visible(after, { maxBytes });
  const now = ({ lines, whole }: Rendered) => ({ lines: ["Now:", ...lines], whole });
  if (!before) return fresh();
  const previous = new Map(render(before, {}).map((item) => [item.ref, item.text]));
  const current = render(after, {});
  const survivors = current.filter((item) => previous.has(item.ref)).map((item) => item.ref);
  const present = new Set(survivors);
  let at = 0;
  for (const ref of previous.keys()) if (present.has(ref) && survivors[at++] !== ref) return now(fresh());
  const changed: (Shown & { mark: string })[] = [];
  const all: (Shown & { mark: string })[] = [];
  let kept = false;
  for (const item of current) {
    const old = previous.get(item.ref);
    previous.delete(item.ref);
    const same = old !== undefined && essence(old) === essence(item.text);
    const mark = same ? "" : old === undefined ? "+ " : "~ ";
    all.push({ ...item, mark });
    if (!same)
      changed.push({
        ...item,
        text: old === undefined ? item.text : essence(item.text),
        joined: item.joined && kept,
        mark,
      });
    kept = !same;
  }
  const gone = [...previous].filter(([, text]) => !text.startsWith('"')).map(([ref]) => ref);
  const removed = gone.length
    ? ["- " + gone.slice(0, 12).join(" ") + (gone.length > 12 ? ` and ${gone.length - 12} more` : "")]
    : [];
  const listed = (items: typeof all) => [...(items.length ? fold(items).map((line) => line.text) : []), ...removed];
  const diff = listed(changed);
  const length = bytes(diff.join("\n"));
  const full = fresh();
  const inPlace = listed(all);
  if (full.whole && bytes(inPlace.join("\n")) <= length + 400)
    return { lines: inPlace, whole: true, same: !diff.length };
  if (length > 400 && (length > maxBytes || bytes(full.lines.join("\n")) < length)) return now(full);
  return { lines: diff, whole: false, same: !diff.length };
}

export function around(view: View, ref: string) {
  const items = render(view, { mode: "full" });
  const at = items.findIndex((item) => item.ref === ref);
  if (at < 0) return [];
  return fold(items.slice(Math.max(0, at - 4), at + 9)).map((line) => line.text);
}

export function search(view: View, text: string) {
  const { lines } = view;
  const needle = text.toLowerCase().replace(/\s+/g, " ").trim();
  const matches: string[] = [];
  let total = 0;
  let shown = -1;
  for (const [i, line] of lines.entries()) {
    if (never.has(line.role) || i <= shown) continue;
    const value = [line.name, ...line.states].join(" ");
    const at = value.toLowerCase().indexOf(needle);
    if (at < 0) continue;
    total++;
    if (total > 10) continue;
    const from = Math.max(0, at - 60);
    const excerpt = (from ? "…" : "") + clip(value.slice(from), needle.length + 180);
    const beside: string[] = [];
    for (shown = i; lines[shown + 1]?.joined && beside.length < 4; shown++) beside.push(show(lines[shown + 1]!));
    matches.push([`${line.ref} ${line.role} ${JSON.stringify(excerpt)}`, ...beside].join(" · "));
  }
  if (!total) return "No matches. The text may be in another tab, in an image, or not loaded yet.";
  if (total > 10) matches.push(`… ${total - 10} more matches. Refine the text.`);
  return marked(matches);
}

const pageLength = 6000;
export function markdownPage(source: string, from: number) {
  const all = source.replace(/\]\((https?:[^)\s]+)\)/g, (_, url: string) => "](" + address(url) + ")");
  let end = Math.min(from + pageLength, all.length);
  if (end < all.length) end = Math.max(all.lastIndexOf("\n", end) + 1, from + pageLength / 2);
  if (!all.length) return "No readable text. Try browser_snapshot or browser_screenshot.";
  return marked(
    [all.slice(from, end).trimEnd()],
    end < all.length || from
      ? `Characters ${from} to ${end} of ${all.length}.${end < all.length ? ` Continue with from=${end}.` : ""}\n`
      : "",
  );
}
