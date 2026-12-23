import { callOver, voiceSession } from "@chitti/core/call.logic";
import { cardAsked, needsHim, pickedText, talkText } from "@chitti/core/chat.logic";
import { cardText } from "@chitti/core/dynamicCard.logic";
import { plainMarkdown } from "@chitti/core/markdown.logic";
import type { Card, ChatHits, SearchHit } from "@chitti/core/protocol";
import { ownWords } from "@chitti/core/questions.logic";
import { excerpt, type Searchable } from "@chitti/core/search.logic";
import type { HistoryEntry } from "../bots/history.logic.ts";
import { relayOnly, withoutScreen } from "../calls/calls.logic.ts";
import { withoutTags } from "../chat/chat.logic.ts";
import { chunks } from "./search.logic.ts";

export type Found = Searchable & { botId: string; kind: SearchHit["kind"]; id: string; mine: boolean };

export const MOST_FOUND = 400;
const CHATS = 12;
const HITS_PER_CHAT = 10;
const FILES_PER_CHAT = 3;
const LEAD_CHARS = 24;
const SHOWN_CHARS = 180;

function outcomeOf(card: Card, answer: HistoryEntry["answer"]): string {
  switch (answer?.type) {
    case undefined:
      return needsHim(card) ? "Waiting for you" : "";
    case "approve":
      return "Approved";
    case "decline":
      return "Declined";
    case "dismissed":
      return "Dismissed";
    case "handled":
      return answer.how === "took-over" ? "You took over" : "Handled elsewhere";
    case "option":
      return card.type === "question" ? `You picked ${pickedText(card, answer.key)}` : "Answered";
    case "login-permission":
    case "access":
      return answer.decision === "no" ? "Declined" : "Allowed";
    case "values":
      return "Answered";
    case "connected":
      return "Connected";
  }
}

function cardWords(card: Card, answer: HistoryEntry["answer"]): string {
  if (card.type === "dynamic") return cardText(card, answer?.type === "values" ? answer.values : undefined);
  if (card.type !== "approval") return [cardAsked(card), answer && ownWords(card, answer)].filter(Boolean).join(" · ");
  const email = card.about?.kind === "email" ? [card.about.email.subject, card.about.email.body] : [];
  return [card.title, ...card.rows.map((row) => row.join(": ")), ...email].join(" · ");
}

export function foundIn({ item, answer }: HistoryEntry): Found[] {
  const base = { botId: item.botId, id: item.id, at: item.at, mine: item.kind === "user" };
  switch (item.kind) {
    case "user":
      return item.spoken ? [] : [{ ...base, kind: "message", text: talkText(item) }];
    case "bot":
      return item.spoken || relayOnly(item.text)
        ? []
        : [{ ...base, kind: "message", text: plainMarkdown(withoutTags(item.text)) }];
    case "card":
      return item.card.type === "watch"
        ? []
        : [
            {
              ...base,
              kind: "card",
              text: [outcomeOf(item.card, answer), cardWords(item.card, answer)].filter(Boolean).join(" · "),
            },
          ];
    case "call": {
      if (!callOver(item) || (item.assistant && !voiceSession(item))) return [];
      const lines = item.lines.filter((line) => !line.typed && line.text !== "[removed]");
      const said = [item.reason ?? "", ...lines.map((line) => withoutScreen(line.text)), ...item.done];
      return chunks(said.filter(Boolean).join("\n\n")).map((text) => ({ ...base, kind: "call", text }));
    }
    default:
      return [];
  }
}

export const foundInFile = (botId: string, path: string, at: number, text: string): Found[] =>
  (text.trim() ? chunks(text) : [""]).map((part) => ({
    botId,
    kind: "file",
    id: path,
    at,
    mine: false,
    text: `${path} · ${part}`,
  }));

export function byChat(found: readonly Found[], query: string): ChatHits[] {
  const chats = new Map<string, Map<string, Found>>();
  for (const hit of found) {
    const hits = chats.get(hit.botId) ?? new Map<string, Found>();
    if (!chats.has(hit.botId)) {
      if (chats.size === CHATS) continue;
      chats.set(hit.botId, hits);
    }
    const key = `${hit.kind} ${hit.id}`;
    const files = [...hits.values()].filter(({ kind }) => kind === "file").length;
    if (hits.has(key) || hits.size === HITS_PER_CHAT) continue;
    if (hit.kind === "file" && files === FILES_PER_CHAT) continue;
    hits.set(key, hit);
  }
  return [...chats].map(([botId, hits]) => ({
    botId,
    hits: [...hits.values()].map(({ kind, id, at, mine, text }): SearchHit => {
      const shown = { at, mine };
      if (kind !== "file") return { ...shown, kind, itemId: id, parts: excerpt(text, query, LEAD_CHARS, SHOWN_CHARS) };
      const inside = text.slice(id.length + 3);
      return { ...shown, kind, path: id, parts: excerpt(inside, query, LEAD_CHARS, SHOWN_CHARS) };
    }),
  }));
}
