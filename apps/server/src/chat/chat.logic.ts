import { isTalk, quoteOf, type Talk } from "@chitti/core/chat.logic";
import { type BotState, HUMAN, type Quote } from "@chitti/core/protocol";

export const WAKING_REACTIONS = ["❓", "👎"];

export const tagOf = (itemId: string) => `[msg ${itemId.slice(0, 8)}]`;

export const withoutTags = (text: string) =>
  text
    .replace(/(\S?)[ \t]*\[msg [0-9a-z-]{4,40}\][ \t]*(\S?)/gi, (_, before: string, after: string) =>
      before && after && !/[.,!?;:)]/.test(after) ? `${before} ${after}` : before + after,
    )
    .trim();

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

export function forModel(s: BotState, text: string, itemId: string | null): string {
  const item = itemId ? s.items.find((i) => i.id === itemId) : undefined;
  const message = !isTalk(item)
    ? text
    : item.replyTo
      ? `${tagOf(item.id)} Kausthubh replied to ${quoted(item.replyTo)}: ${text}`
      : `${tagOf(item.id)} ${text}`;
  return [...unseenReactions(s), message].filter(Boolean).join("\n");
}
