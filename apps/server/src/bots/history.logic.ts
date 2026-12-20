import { spokenItem } from "@chitti/core/call.logic";
import { displayedAnswer } from "@chitti/core/cards.logic";
import { cardAsked, cardOutcome } from "@chitti/core/chat.logic";
import type { CardAnswer, ChatItem, EventBody } from "@chitti/core/protocol";
import { callNote } from "../calls/calls.logic.ts";
import { attachedPaths } from "../chat/chat.logic.ts";

export const HISTORY_PAGE = 20;
const TEXT_MAX = 600;

export type HistoryEntry = { item: ChatItem; answer: CardAnswer | null };

export type HistoryQuery = { item_id?: string; query?: string; before?: string; limit?: number };

const clip = (text: string, words: string[] = []) => {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= TEXT_MAX) return flat;
  const lower = flat.toLowerCase();
  const last = Math.max(0, ...words.map((word) => lower.indexOf(word)));
  if (last < TEXT_MAX / 2) return `${flat.slice(0, TEXT_MAX - 1)}…`;
  const start = Math.min(last - TEXT_MAX / 2, flat.length - TEXT_MAX + 1);
  const end = start + TEXT_MAX - 1;
  return end === flat.length ? `…${flat.slice(start)}` : `…${flat.slice(start, end - 1)}…`;
};

function stamp(at: number) {
  return new Date(at).toISOString().slice(0, 16).replace("T", " ");
}

function line({ item, answer }: HistoryEntry, words: string[]): string | null {
  const head = `[${item.id}] ${stamp(item.at)}`;
  switch (item.kind) {
    case "user":
      return `${head} Kausthubh: ${clip(item.text, words)}${attachedPaths(item.attachments)}`;
    case "bot":
      return `${head} You: ${clip(item.text, words)}`;
    case "error":
      return `${head} Error: ${clip(item.text, words)}`;
    case "card": {
      return `${head} Card: ${clip(cardAsked(item.card))} (${clip(cardOutcome(item.card, answer))})`;
    }
    case "note":
      return `${head} ${clip(item.text, words)}`;
    case "call":
      return item.status === "ended" || item.status === "failed"
        ? `${head} ${clip(callNote(item))}`
        : `${head} Call ${item.from === "bot" ? "to" : "from"} Kausthubh: ${item.status}`;
    case "steps":
      return null;
  }
}

function searchable({ item, answer }: HistoryEntry): string {
  if (item.kind === "user" || item.kind === "bot" || item.kind === "error") return item.text;
  if (item.kind === "card") return `${JSON.stringify(item.card)} ${cardOutcome(item.card, answer)}`;
  if (item.kind === "call") return item.lines.map((l) => l.text).join(" ");
  return "";
}

export function historyPage(entries: readonly HistoryEntry[], q: HistoryQuery): string {
  if (q.item_id) {
    const row = entries.find((e) => e.item.id === q.item_id);
    if (!row || row.item.kind === "steps") return "No such message in this chat.";
    if (row.item.kind === "bot" || row.item.kind === "user") {
      const item = row.item;
      const text = item.text.replace(/\s+/g, " ").trim();
      return `[${item.id}] ${stamp(item.at)} ${item.kind === "bot" ? "You" : "Kausthubh"}: ${text.length > 1800 ? `${text.slice(0, 1799)}…` : text}`;
    }
    return line(row, []) ?? "No such message in this chat.";
  }
  const limit = Math.min(Math.max(q.limit ?? HISTORY_PAGE, 1), 50);
  let pool = entries.filter((e) => e.item.kind !== "steps");
  if (q.before) {
    const index = pool.findIndex((e) => e.item.id === q.before);
    const date = Date.parse(q.before);
    if (index >= 0) pool = pool.slice(0, index);
    else if (!Number.isNaN(date)) pool = pool.filter((e) => e.item.at < date);
    else return `No message with id ${q.before}, and it isn't a date.`;
  }
  const words = (q.query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length) pool = pool.filter((e) => words.every((w) => searchable(e).toLowerCase().includes(w)));
  if (!pool.length) return words.length ? "Nothing in this chat matches that." : "Nothing older in this chat.";
  const page = pool.slice(-limit);
  const lines = page.map((entry) => line(entry, words)).filter(Boolean);
  const more =
    pool.length > page.length
      ? `\n(${pool.length - page.length} more before this; pass before="${page[0]!.item.id}")`
      : "";
  return `${lines.join("\n")}${more}`;
}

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
