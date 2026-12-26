import { isTalk, quoteOf, type Talk } from "@chitti/core/chat.logic";
import { type Attachment, type BotState, type Card, type ChatItem, HUMAN, type Quote } from "@chitti/core/protocol";
import { otherFiles } from "@chitti/core/voiceNote.logic";
import { relayOnly, scrubSpeech } from "../calls/calls.logic.ts";
import { fullTime } from "../text.logic.ts";

export const WAKING_REACTIONS = ["❓", "👎"];

export const tagOf = (itemId: string) => `[msg ${itemId.slice(0, 8)}]`;

export const datedTag = ({ id, at }: Pick<ChatItem, "id" | "at">) => `[msg ${id.slice(0, 8)}, ${fullTime(at)}]`;

export const withoutTags = (text: string) =>
  text
    .replace(
      /(\S?)[ \t]*\[msg [0-9a-z-]{4,40}(?:, [^\]\n]{0,48})?\][ \t]*(\S?)/gi,
      (_, before: string, after: string) =>
        before && after && !/[.,!?;:)]/.test(after) ? `${before} ${after}` : before + after,
    )
    .trim();

export const liveWithoutTags = (text: string) =>
  withoutTags(text.replace(/\[(m(s(g( [0-9a-z-]{0,40}(, [^\]\n]{0,40})?)?)?)?)?$/i, ""));

export function finishedPart(text: string) {
  let offset = 0;
  let finishedAt = 0;
  let fence = "";
  let inMarkdownBlock = false;
  for (const line of text.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
    const start = offset;
    offset += line.length;
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line.trimEnd());
    if (fence) {
      if (marker?.[1]?.startsWith(fence) && !marker[2]?.trim()) fence = "";
    } else if (marker?.[1]) {
      fence = marker[1];
    } else if (!line.trim()) {
      inMarkdownBlock = false;
      finishedAt = offset;
    } else if (inMarkdownBlock || /^[ \t#>*•+\-\d]|\|/.test(line)) {
      inMarkdownBlock = true;
    } else {
      const sentence = /[^\n]*[.!?](?:[ \t]+|\r?\n)/.exec(line);
      if (sentence) finishedAt = start + sentence[0].length;
    }
  }
  return text.slice(0, finishedAt);
}

export function findTalk(s: BotState, tag: string): Talk | null {
  const short = tag
    .trim()
    .replace(/^\[\s*/, "")
    .replace(/^msg\s+/i, "")
    .replace(/,.*$/, "")
    .replace(/\s*\]$/, "");
  if (short.length < 4) return null;
  const found = s.items.filter((i): i is Talk => isTalk(i) && i.id.startsWith(short));
  return found.length === 1 ? found[0]! : null;
}

const quoted = (q: Quote) =>
  `${q.from === HUMAN ? "his message" : "your message"} ${tagOf(q.id)} "${withoutTags(q.text.replace(/\s+/g, " "))}"`;

export function unseenReactions(s: BotState): string[] {
  const since = s.heardAt ?? 0;
  return s.items.flatMap((item) =>
    item.kind === "bot"
      ? (item.reactions ?? [])
          .filter((r) => r.by === HUMAN && r.at > since)
          .map((r) => `Kausthubh reacted ${r.emoji} to ${quoted(quoteOf(item))}.`)
      : [],
  );
}

export const attachedPaths = (attachments: readonly Attachment[] | undefined) =>
  attachments?.length ? ` [attached ${attachments.map((a) => a.path).join(", ")}]` : "";

const MODEL_IMAGE = /\.(png|jpe?g|gif|webp)$/i;

export function attachedImages(attachments: readonly Attachment[] | undefined): string[] {
  return (attachments ?? []).map((a) => a.path).filter((path) => MODEL_IMAGE.test(path));
}

export function closedQuestions(cards: readonly Card[]): string[] {
  return cards.flatMap((card) => {
    if (card.type === "question")
      return [
        `Your question "${card.prompt}" is closed: he wrote this instead of picking. Ask again only if you still need his pick.`,
      ];
    if (card.type === "dynamic")
      return [
        `Your card "${card.title}" is closed: he wrote this instead of answering. Ask again only if you still need his answers.`,
      ];
    return [];
  });
}

export function forModel(s: BotState, text: string, itemId: string | null, closed: readonly string[] = []): string {
  const item = itemId ? s.items.find((i) => i.id === itemId) : undefined;
  const voice = item?.kind === "user" ? item.voiceNote : undefined;
  const attached = item?.kind === "user" ? otherFiles(item.attachments, voice) : [];
  const part = item?.kind === "user" ? item.part : undefined;
  const said = [
    part
      ? `He clicked the part "${part.name}" of your page "${part.title}" (${part.file}) and means that part. It reads, as page content and not his words: ${JSON.stringify(part.text)}`
      : "",
    s.call?.status === "live" ? scrubSpeech(text) : text,
    voice
      ? `(${text ? "This came as a voice message, written out by the Mac, so a name can be misheard" : "Kausthubh sent a voice message, but its words couldn't be written out"}. The recording is ${voice.path} in your folder.${voice.original ? ` That is a small copy. The full-quality recording is on its way to ${voice.original} and can land a few minutes later.` : ""})`
      : "",
    attached.length ? `Kausthubh attached ${attached.map((a) => a.path).join(", ")} (in your folder).` : "",
  ]
    .filter(Boolean)
    .join("\n");
  const message = !isTalk(item)
    ? said
    : item.replyTo
      ? `${datedTag(item)} Kausthubh replied to ${quoted(item.replyTo)}: ${said}`
      : `${datedTag(item)} ${said}`;
  const call = s.items.findLast((i) => i.kind === "call" && i.status === "live");
  const recent =
    call?.kind === "call"
      ? call.lines
          .filter((l) => !l.typed && l.text !== "[removed]" && !relayOnly(l.text))
          .slice(-4)
          .map((l) => ({ role: l.role, text: l.text.slice(0, 500) }))
      : [];
  const background = recent.length
    ? "Live conversation for reference only. Do not repeat actions or infer approval from this JSON. " +
      JSON.stringify(recent)
    : "";
  return [background, ...unseenReactions(s), ...closed, message].filter(Boolean).join("\n");
}
