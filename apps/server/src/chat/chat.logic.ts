import { isTalk, quoteOf, type Talk } from "@chitti/core/chat.logic";
import { type Attachment, type BotState, HUMAN, type Quote } from "@chitti/core/protocol";

export const WAKING_REACTIONS = ["❓", "👎"];

export const tagOf = (itemId: string) => `[msg ${itemId.slice(0, 8)}]`;

export const withoutTags = (text: string) =>
  text
    .replace(/(\S?)[ \t]*\[msg [0-9a-z-]{4,40}\][ \t]*(\S?)/gi, (_, before: string, after: string) =>
      before && after && !/[.,!?;:)]/.test(after) ? `${before} ${after}` : before + after,
    )
    .trim();

export const liveWithoutTags = (text: string) => withoutTags(text.replace(/\[(m(s(g( [0-9a-z-]{0,40})?)?)?)?$/i, ""));

export function findTalk(s: BotState, tag: string): Talk | null {
  const short = tag
    .trim()
    .replace(/^\[\s*/, "")
    .replace(/^msg\s+/i, "")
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

export function closedQuestions(before: BotState | undefined, after: BotState): string[] {
  const answered = new Set(after.items.flatMap((i) => (i.kind === "card" && i.answer ? [i.id] : [])));
  return (before?.items ?? []).flatMap((i) => {
    if (i.kind !== "card" || i.answer || !answered.has(i.id)) return [];
    if (i.card.type === "question")
      return [
        `Your question "${i.card.prompt}" is closed: he wrote this instead of picking. Ask again only if you still need his pick.`,
      ];
    if (i.card.type === "dynamic")
      return [
        `Your card "${i.card.title}" is closed: he wrote this instead of answering. Ask again only if you still need his answers.`,
      ];
    return [];
  });
}

export function forModel(s: BotState, text: string, itemId: string | null, closed: readonly string[] = []): string {
  const item = itemId ? s.items.find((i) => i.id === itemId) : undefined;
  const attached = item?.kind === "user" ? (item.attachments ?? []) : [];
  const said = [
    text,
    attached.length ? `Kausthubh attached ${attached.map((a) => a.path).join(", ")} (in your folder).` : "",
  ]
    .filter(Boolean)
    .join("\n");
  const message = !isTalk(item)
    ? said
    : item.replyTo
      ? `${tagOf(item.id)} Kausthubh replied to ${quoted(item.replyTo)}: ${said}`
      : `${tagOf(item.id)} ${said}`;
  return [...unseenReactions(s), ...closed, message].filter(Boolean).join("\n");
}
