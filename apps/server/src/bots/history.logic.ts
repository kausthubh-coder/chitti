import { spokenItem } from "@chitti/core/call.logic";
import { displayedAnswer } from "@chitti/core/cards.logic";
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
  "call.ended",
] as const satisfies EventBody["type"][];

export function historyEntries(events: readonly (EventBody & { at?: number })[], botId: string): HistoryEntry[] {
  const byId = new Map<string, HistoryEntry>();
  const voice = new Map<string, number>();
  for (const e of events) {
    if (e.type === "call.started" && e.botId === botId && e.assistant) voice.set(e.callId, 0);
    else if (e.type === "call.started" && e.botId === botId) {
      const at = e.at ?? 0;
      byId.set(e.callId, {
        item: {
          kind: "call",
          id: e.callId,
          botId,
          at,
          from: e.from,
          reason: e.reason,
          status: "ringing",
          answeredAt: null,
          endedAt: null,
          endedSeq: null,
          lines: [],
          done: [],
        },
        answer: null,
      });
    }
    if (e.type === "item.added" && e.item.botId === botId) {
      byId.delete(e.item.id);
      byId.set(e.item.id, { item: e.item, answer: e.item.kind === "card" ? e.item.answer : null });
      if (e.item.kind === "card")
        for (const id of e.item.supersedes ?? []) {
          const older = byId.get(id);
          if (older?.item.kind === "card" && !older.answer) older.answer = { type: "dismissed" };
        }
    }
    if (e.type === "card.answered" || e.type === "card.closed") {
      const found = byId.get(e.itemId);
      if (found?.item.kind === "card" && !found.answer)
        found.answer = e.type === "card.closed" ? displayedAnswer(e.close) : e.answer;
    }
    const said = e.type === "call.said" ? voice.get(e.callId) : undefined;
    if (e.type === "call.said" && said !== undefined) voice.set(e.callId, said + 1);
    if (e.type === "call.said" && said !== undefined && !e.typed) {
      const item = spokenItem({ id: e.callId, botId }, said, { role: e.role, text: e.text, at: e.at ?? 0 });
      byId.set(item.id, { item, answer: null });
    }
    if (e.type === "call.said" || e.type === "call.did" || e.type === "call.answered" || e.type === "call.ended") {
      const found = byId.get(e.callId);
      if (found?.item.kind !== "call") continue;
      const c = found.item;
      found.item =
        e.type === "call.said"
          ? { ...c, lines: [...c.lines, { role: e.role, text: e.text, at: e.at ?? c.at }] }
          : e.type === "call.did"
            ? { ...c, done: [...c.done, e.text] }
            : e.type === "call.answered"
              ? { ...c, status: "live", answeredAt: e.at ?? c.at }
              : { ...c, status: e.status, endedAt: e.at ?? c.at };
    }
  }
  return [...byId.values()];
}
