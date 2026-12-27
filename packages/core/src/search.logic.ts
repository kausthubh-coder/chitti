import type { ChatHits, SearchHit } from "./protocol.ts";

export type Searchable = { at: number; text: string; name?: string };

type Word = { word: string; stem: string; group: string | undefined };
type Wanted = Word & { unfinished: boolean };
type Indexed<T> = { key: string; doc: T; names: string[]; length: number };

const NAME_WEIGHT = 4;
const MOST_COUNTED = 63;
const TYPOS_BELOW = 5;
const PHRASES_CHECKED = 50;
const DEAD_KEPT = 2_000;

const TIMES = new Set("last week month yesterday today earlier before ago".split(" "));
const COMMON = new Set([
  ..."a an and are as at be by did do does for from had has have he his how i in is it its me my of on or our she so that the their them then there they this to us was we were what whats when where which who why will with you your about".split(
    " ",
  ),
  ...TIMES,
]);

const GROUPS = new Map(
  [
    "resume cv",
    "application apply applied",
    "email mail gmail inbox mailbox",
    "homework assignment coursework",
    "repository repo",
    "internship intern",
    "deadline due",
    "flight airfare",
    "reservation booking book",
    "appointment appt",
    "decide decision choose chose pick picked agree agreed settle",
    "decline deny reject",
    "price cost",
  ].flatMap((group) => group.split(" ").map((word) => [stemOf(word), group] as const)),
);

function stemOf(word: string): string {
  if (word.length <= 4) return word.replace(/([^su])s$/, "$1");
  const base = word
    .replace(/(?:ies|ied)$/, "y")
    .replace(/(x|ch|sh|ss)es$/, "$1")
    .replace(/([^su])s$/, "$1")
    .replace(/^(.*[aeiouy].*?)(?:ing|(?<!e)ed)$/, "$1")
    .replace(/([^lsz])\1$/, "$1")
    .replace(/(.{4})ll$/, "$1l");
  if (base.length === 3 && base !== word && /^[^aeiou][aeiou][^aeiouwxy]$/.test(base) && !/(.)\1(?:ing|ed)$/.test(word))
    return `${base}e`;
  return base.length > 4 ? base.replace(/e$/, "") : base;
}

const wordOf = (word: string): Word => {
  const stem = stemOf(word);
  return { word, stem, group: GROUPS.get(stem) };
};

const wordsIn = (text: string): string[] =>
  text
    .normalize("NFD")
    .replace(/\p{M}|(?<=\p{L})['’](?=\p{L})/gu, "")
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? [];

function wantedIn(query: string, unfinished: boolean): Wanted[] {
  const words = wordsIn(query);
  return words.flatMap((word, index) =>
    COMMON.has(word) || words.indexOf(word) < index
      ? []
      : [
          {
            ...wordOf(word),
            unfinished: unfinished && index === words.length - 1 && /[\p{L}\p{N}\p{M}]$/u.test(query),
          },
        ],
  );
}

function commonPhrase(query: string): RegExp | null {
  const words = wordsIn(query);
  if (words.some((word) => !COMMON.has(word)) || (words.length < 2 && !TIMES.has(words[0] ?? ""))) return null;
  const apart = words.map((word) => [...word].join("['’]?")).join("[^\\p{L}\\p{N}]+");
  return new RegExp(`(?<![\\p{L}\\p{N}])${apart}(?![\\p{L}\\p{N}])`, "giu");
}

function withinTypos(typed: string, word: string, typos: number, unfinished: boolean): boolean {
  let at = 0;
  while (at < typed.length && typed[at] === word[at]) at++;
  if (at === typed.length) return unfinished || word.length - at <= typos;
  if (!typos) return false;
  const rest = (skipTyped: number, skipWord: number) =>
    withinTypos(typed.slice(at + skipTyped), word.slice(at + skipWord), typos - 1, unfinished);
  return (
    rest(1, 1) || rest(1, 0) || rest(0, 1) || (typed[at] === word[at + 1] && typed[at + 1] === word[at] && rest(2, 2))
  );
}

const typosIn = (word: string) => (word.length < 5 || /\d/.test(word) ? 0 : word.length < 9 ? 1 : 2);

function closeness(wanted: Wanted, found: Word, typos: boolean): number {
  if (found.word === wanted.word) return 1;
  if (found.stem === wanted.stem) return 0.9;
  if (wanted.unfinished && found.word.startsWith(wanted.word)) return WORD_START;
  if (wanted.group && found.group === wanted.group) return 0.5;
  if (!typos || found.word[0] !== wanted.word[0]) return 0;
  const allowed = typosIn(wanted.word);
  if (!allowed || found.word.length < wanted.word.length - allowed) return 0;
  if (!wanted.unfinished && found.word.length > wanted.word.length + allowed) return 0;
  return withinTypos(wanted.word, found.word, allowed, wanted.unfinished) ? 0.4 : 0;
}

export function searchIndex<T extends Searchable>() {
  let docs: (Indexed<T> | null)[] = [];
  let live = 0;
  let totalLength = 0;
  const keys = new Map<string, number[]>();
  const words = new Map<string, Word & { found: number[] }>();

  function add(key: string, doc: T) {
    const id = docs.length;
    const counts = new Map<string, number>();
    const names = doc.name ? wordsIn(doc.name) : [];
    const said = wordsIn(doc.text);
    for (const word of said) if (!COMMON.has(word)) counts.set(word, (counts.get(word) ?? 0) + 1);
    for (const word of names) if (!COMMON.has(word)) counts.set(word, (counts.get(word) ?? 0) + NAME_WEIGHT);
    for (const [word, count] of counts) {
      const posting = id * (MOST_COUNTED + 1) + Math.min(count, MOST_COUNTED);
      const known = words.get(word);
      if (known) known.found.push(posting);
      else words.set(word, { ...wordOf(word), found: [posting] });
    }
    const length = said.length + names.length;
    docs.push({ key, doc, names, length });
    live++;
    totalLength += length;
    return id;
  }

  function forgetDead() {
    const moved = new Map<number, number>();
    const kept: Indexed<T>[] = [];
    for (const [id, entry] of docs.entries()) if (entry) moved.set(id, kept.push(entry) - 1);
    for (const [word, entry] of words) {
      entry.found = entry.found.flatMap((posting) => {
        const count = posting % (MOST_COUNTED + 1);
        const id = moved.get((posting - count) / (MOST_COUNTED + 1));
        return id === undefined ? [] : [id * (MOST_COUNTED + 1) + count];
      });
      if (!entry.found.length) words.delete(word);
    }
    for (const [key, ids] of keys)
      keys.set(
        key,
        ids.map((id) => moved.get(id)!),
      );
    docs = kept;
  }

  function put(key: string, next: readonly T[]) {
    for (const id of keys.get(key) ?? []) {
      totalLength -= docs[id]!.length;
      live--;
      docs[id] = null;
    }
    if (next.length)
      keys.set(
        key,
        next.map((doc) => add(key, doc)),
      );
    else keys.delete(key);
    if (docs.length - live > Math.max(DEAD_KEPT, live)) forgetDead();
  }

  function score(wanted: readonly Wanted[], anyWord: boolean, typos: boolean, only: (doc: T) => boolean) {
    const scores = new Float64Array(docs.length);
    const matched = new Uint8Array(docs.length);
    const average = totalLength / live || 1;
    for (const want of wanted) {
      const counts = new Float32Array(docs.length);
      for (const word of words.values()) {
        const weight = closeness(want, word, typos);
        if (!weight) continue;
        for (const posting of word.found) {
          const count = posting % (MOST_COUNTED + 1);
          counts[(posting - count) / (MOST_COUNTED + 1)]! += weight * count;
        }
      }
      let found = 0;
      for (let id = 0; id < counts.length; id++) if (counts[id] && docs[id]) found++;
      const rarity = Math.log(1 + (live - found + 0.5) / (found + 0.5));
      for (let id = 0; id < counts.length; id++) {
        const entry = docs[id];
        const count = counts[id]!;
        if (!count || !entry) continue;
        matched[id]!++;
        scores[id]! += (rarity * count * 2.2) / (count + 1.2 * (0.25 + (0.75 * entry.length) / average));
      }
    }
    return docs.flatMap((entry, id) =>
      entry && matched[id]! >= (anyWord ? 1 : wanted.length) && only(entry.doc) ? [{ entry, score: scores[id]! }] : [],
    );
  }

  function find(
    query: string,
    { limit, anyWord = false, only = () => true }: { limit: number; anyWord?: boolean; only?: (doc: T) => boolean },
  ): T[] {
    const typed = wordsIn(query);
    const wanted = wantedIn(query, !anyWord);
    const best = (a: Scored, b: Scored) =>
      Math.round(b.score * 10) - Math.round(a.score * 10) || b.entry.doc.at - a.entry.doc.at;
    type Scored = ReturnType<typeof score>[number];
    const common = commonPhrase(query);
    if (common)
      return docs
        .flatMap((entry) =>
          entry && only(entry.doc) && entry.doc.text.search(common) >= 0 ? [{ entry, score: 0 }] : [],
        )
        .sort(best)
        .slice(0, limit)
        .map(({ entry }) => entry.doc);
    if (!anyWord && (!wanted.length || (wanted.length === 1 && wanted[0]!.word.length === 1))) {
      const start = typed.at(-1);
      if (!start) return [];
      return docs
        .flatMap((entry) =>
          entry?.names.some((name) => name.startsWith(start)) && only(entry.doc) ? [{ entry, score: 0 }] : [],
        )
        .sort(best)
        .slice(0, limit)
        .map(({ entry }) => entry.doc);
    }
    const phrase = typed.join(" ");
    const ranked = (typos: boolean) => {
      const found = score(wanted, anyWord, typos, only).sort(best);
      if (typed.length > 1)
        for (const hit of found.slice(0, PHRASES_CHECKED))
          if (wordsIn(hit.entry.doc.text).join(" ").includes(phrase)) hit.score *= 1.5;
      return found
        .sort(best)
        .slice(0, limit)
        .map(({ entry }) => entry.doc);
    };
    const exact = ranked(false);
    if (exact.length >= Math.min(limit, TYPOS_BELOW) || !wanted.some(({ word }) => typosIn(word))) return exact;
    return [...new Set([...exact, ...ranked(true)])].slice(0, limit);
  }

  return { put, find };
}

const ASKED = new Set("ask asked asks chat said say says talk tell told".split(" "));

export function namedChat(query: string, bots: readonly { id: string; name: string }[]) {
  const words = wordsIn(query);
  for (const { id, name } of bots) {
    const called = wordsIn(name);
    const at = words.findIndex((_, start) => called.every((word, i) => words[start + i] === word));
    if (!called.length || at < 0) continue;
    const rest = words.filter((word, i) => (i < at || i >= at + called.length) && !ASKED.has(word));
    if (rest.some((word) => !COMMON.has(word))) return { botId: id, query: rest.join(" ") };
  }
  return null;
}

export type Named = { key: string; label: string; words: string };

export function findNamed<T extends Named>(entries: readonly T[], query: string, limit = 8): T[] {
  const index = searchIndex<Searchable & { entry: T }>();
  for (const [place, entry] of entries.entries())
    index.put(entry.key, [{ at: -place, name: entry.label, text: entry.words, entry }]);
  return index.find(query, { limit }).map(({ entry }) => entry);
}

const NAME_LETTERS = 3;
const NAMES_FIRST = 3;
const WORD_START = 0.7;

function isNamed(query: string, label: string): boolean {
  const typed = wordsIn(query);
  const name = wordsIn(label);
  if (!typed.length) return false;
  if (typed.join(" ") === name.join(" ")) return true;
  const wanted = wantedIn(query, true);
  const words = name.filter((word) => !COMMON.has(word)).map(wordOf);
  if (!wanted.length || wanted.length * 2 < words.length || typed.join("").length < NAME_LETTERS) return false;
  return wanted.every((want) => words.some((word) => closeness(want, word, false) >= WORD_START));
}

export function splitByName<T extends Named>(entries: readonly T[], query: string): { named: T[]; rest: T[] } {
  const named = entries
    .filter(({ label }) => isNamed(query, label))
    .sort((a, b) => wordsIn(a.label).length - wordsIn(b.label).length)
    .slice(0, NAMES_FIRST);
  return { named, rest: findNamed(entries, query).filter((entry) => !named.includes(entry)) };
}

const ROUTINE_VERB = /^\s*(?:run|start|pause|stop|resume|turn (?:on|off))\s+(?=\S)/i;

export function findRoutines<T extends Named>(routines: readonly T[], query: string) {
  const whole = splitByName(routines, query);
  if (whole.named.length) return whole;
  const asked = splitByName(routines, query.replace(ROUTINE_VERB, ""));
  return asked.named.length ? asked : whole;
}

export const HIT_KINDS: Record<SearchHit["kind"], string> = {
  message: "Messages",
  card: "Questions",
  file: "Files",
  call: "Calls",
};

export function kindsFound(chats: readonly ChatHits[]): [SearchHit["kind"], number][] {
  const count = (kind: SearchHit["kind"]) =>
    chats.reduce((sum, { hits }) => sum + hits.filter((hit) => hit.kind === kind).length, 0);
  return (Object.keys(HIT_KINDS) as SearchHit["kind"][])
    .map((kind): [SearchHit["kind"], number] => [kind, count(kind)])
    .filter(([, found]) => found > 0);
}

export function bestAndRest(chats: readonly ChatHits[], kind: SearchHit["kind"] | null) {
  const [first] = chats;
  if (kind || !first?.hits[0])
    return {
      best: null,
      groups: chats
        .map(({ botId, hits }) => ({ botId, hits: hits.filter((hit) => !kind || hit.kind === kind) }))
        .filter(({ hits }) => hits.length),
    };
  const rest = [{ ...first, hits: first.hits.slice(1) }, ...chats.slice(1)];
  return { best: { botId: first.botId, hit: first.hits[0] }, groups: rest.filter(({ hits }) => hits.length) };
}

export function hitLead(hit: SearchHit): string {
  if (hit.kind === "file") return `${hit.path.split("/").at(-1)}: `;
  if (hit.kind === "call") return "Call: ";
  return hit.mine ? "You: " : "";
}

export type ExcerptPart = { text: string; hit: boolean };

export function excerpt(text: string, query: string, lead: number, chars: number, anyWord = false): ExcerptPart[] {
  const flat = text.replace(/\s+/g, " ").trim();
  const wanted = wantedIn(query, !anyWord);
  const spots = [...flat.matchAll(/[\p{L}\p{N}\p{M}]+(?:['’][\p{L}\p{N}\p{M}]+)*/gu)].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
    word: wordOf(wordsIn(match[0])[0] ?? ""),
  }));
  const common = commonPhrase(query);
  const hits = common
    ? [...flat.matchAll(common)].map(({ index, 0: found }) => ({
        start: index,
        end: index + found.length,
        want: found,
      }))
    : wanted
        .flatMap((want) => {
          const exact = spots.filter(({ word }) => closeness(want, word, false));
          const found = exact.length ? exact : spots.filter(({ word }) => closeness(want, word, true));
          return found.map(({ start, end }) => ({ start, end, want }));
        })
        .sort((a, b) => a.start - b.start);
  const reach = chars - lead;
  let first = hits[0];
  let most = 0;
  for (const hit of hits) {
    const near = new Set(
      hits.filter(({ start, end }) => start >= hit.start && end <= hit.start + reach).map(({ want }) => want),
    ).size;
    if (near > most) [first, most] = [hit, near];
  }
  const from = Math.max(0, (first?.start ?? 0) - lead);
  const space = flat.indexOf(" ", from) + 1;
  const start = flat.length <= chars || !from ? 0 : space && space <= first!.start ? space : from;
  const end = Math.min(flat.length, start + chars);
  const parts: ExcerptPart[] = [];
  const push = (part: string, hit: boolean) => {
    if (part) parts.push({ text: part, hit });
  };
  let at = start;
  push(start ? "…" : "", false);
  for (const hit of hits) {
    if (hit.start < at || hit.end > end) continue;
    push(flat.slice(at, hit.start), false);
    push(flat.slice(hit.start, hit.end), true);
    at = hit.end;
  }
  push(flat.slice(at, end) + (end < flat.length ? "…" : ""), false);
  return parts;
}
