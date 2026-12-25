import { spokenItem } from "@chitti/core/call.logic";
import { displayedAnswer } from "@chitti/core/cards.logic";
import { cardAsSent } from "@chitti/core/emailEdit.logic";
import type { CardAnswer, ChatItem, EventBody } from "@chitti/core/protocol";

export type HistoryEntry = { item: ChatItem; answer: CardAnswer | null };

export const HISTORY_EVENTS = [
  "item.added",
  "card.answered",
  "card.closed",
  "call.started",
  "call.answered",
  "call.said",
  "call.did",
  "call.summary",
  "call.ended",
] as const satisfies EventBody["type"][];

type Dated = EventBody & { at?: number };

export function chatHistory(botId: string) {
  const byId = new Map<string, HistoryEntry>();

  function add(e: Dated): string[] {
    if (e.type === "item.added") {
      if (e.item.botId !== botId) return [];
      byId.delete(e.item.id);
      byId.set(e.item.id, { item: e.item, answer: e.item.kind === "card" ? e.item.answer : null });
      const older = (e.item.kind === "card" ? (e.item.supersedes ?? []) : []).filter((id) => {
        const entry = byId.get(id);
        if (entry?.item.kind !== "card" || entry.answer) return false;
        entry.answer = { type: "dismissed" };
        return true;
      });
      return [e.item.id, ...older];
    }
    if (e.type === "card.answered" || e.type === "card.closed") {
      const found = byId.get(e.itemId);
      if (found?.item.kind !== "card" || found.answer) return [];
      found.answer = e.type === "card.closed" ? displayedAnswer(e.close) : e.answer;
      found.item = { ...found.item, card: cardAsSent(found.item.card, found.answer) };
      return [e.itemId];
    }
    if (e.type === "call.started") {
      if (e.botId !== botId) return [];
      byId.set(e.callId, {
        item: {
          kind: "call",
          id: e.callId,
          botId,
          at: e.at ?? 0,
          from: e.from,
          reason: e.reason,
          ...(e.assistant ? { assistant: true as const } : {}),
          status: "ringing",
          answeredAt: null,
          endedAt: null,
          endedSeq: null,
          lines: [],
          done: [],
        },
        answer: null,
      });
      return [e.callId];
    }
    if (
      e.type !== "call.said" &&
      e.type !== "call.did" &&
      e.type !== "call.summary" &&
      e.type !== "call.answered" &&
      e.type !== "call.ended"
    )
      return [];
    const found = byId.get(e.callId);
    if (found?.item.kind !== "call") return [];
    const c = found.item;
    if (e.type === "call.said") {
      const line = { role: e.role, text: e.text, at: e.at ?? c.at };
      if (c.assistant && !e.typed) {
        const spoken = spokenItem(c, c.lines.length, { ...line, at: e.at ?? 0 });
        byId.set(spoken.id, { item: spoken, answer: null });
      }
      found.item = { ...c, lines: [...c.lines, c.assistant && e.typed ? { ...line, typed: true } : line] };
    } else if (e.type === "call.did") found.item = { ...c, done: [...c.done, e.text] };
    else if (e.type === "call.summary") found.item = { ...c, summary: e.summary };
    else if (e.type === "call.answered") found.item = { ...c, status: "live", answeredAt: e.at ?? c.at };
    else found.item = { ...c, status: e.status, endedAt: e.at ?? c.at };
    return [e.callId];
  }

  return { byId, add };
}

export function historyEntries(events: readonly Dated[], botId: string): HistoryEntry[] {
  const history = chatHistory(botId);
  for (const event of events) history.add(event);
  return [...history.byId.values()].filter(({ item }) => item.kind !== "call" || !item.assistant);
}
