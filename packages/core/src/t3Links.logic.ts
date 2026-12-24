export type ThreadRef = { id: string; machine?: string; title?: string };
export type ThreadTextPart = { text: string } | { thread: ThreadRef };

const HOSTED = "https://app.t3.codes/threads/";
const TARGET = String.raw`t3-thread://v[12]/[^\s()<>\]]+|https://(?:nightly\.)?app\.t3\.codes/threads/[^\s()<>\]/]+/[^\s()<>\]/?#]+`;
const LINK = new RegExp(
  String.raw`\[Thread: (?<pasted>[^\n]*?); ref=thread_(?<ref>[^\s\]]+)\]|\[(?<label>[^\]\n]*)\]\((?<href>${TARGET})\)|(?<bare>${TARGET})`,
  "g",
);

function targetOf(href: string): ThreadRef | null {
  const path = href.replace(/^t3-thread:\/\/v[12]\/|^https:\/\/[^/]+\/threads\//, "");
  try {
    const [first, second, ...more] = path
      .replace(/[.,;:!?]+$/, "")
      .split("/")
      .map(decodeURIComponent);
    if (!first || more.length) return null;
    return second ? { id: second, machine: first } : { id: first };
  } catch {
    return null;
  }
}

export function threadTextParts(text: string): ThreadTextPart[] {
  const parts: ThreadTextPart[] = [];
  let last = 0;
  for (const match of text.matchAll(LINK)) {
    const { pasted, ref, label, href, bare } = match.groups!;
    const target = ref ? { id: ref } : targetOf((href ?? bare)!);
    if (!target) continue;
    if (match.index > last) parts.push({ text: text.slice(last, match.index) });
    const title = (pasted ?? label)?.trim();
    parts.push({ thread: { ...target, ...(title ? { title } : {}) } });
    last = match.index + (bare ? bare.replace(/[.,;:!?]+$/, "").length : match[0].length);
  }
  if (last < text.length || !parts.length) parts.push({ text: text.slice(last) });
  return parts;
}

export function threadRefOf(text: string): ThreadRef {
  const [linked] = threadTextParts(text.trim()).flatMap((part) => ("thread" in part ? [part.thread] : []));
  return linked ?? { id: text.trim().replace(/^thread_/, "") };
}

export const hostedThreadLink = (machine: string, id: string) =>
  `${HOSTED}${encodeURIComponent(machine)}/${encodeURIComponent(id)}`;

export const threadTitle = (ref: ThreadRef) => ref.title || "T3 thread";

export const withThreadTitles = (text: string) =>
  threadTextParts(text)
    .map((part) => ("thread" in part ? threadTitle(part.thread) : part.text))
    .join("");
