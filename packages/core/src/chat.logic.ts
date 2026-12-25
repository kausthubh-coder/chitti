import { callOver, foldedIntoCall } from "./call.logic.ts";
import { connectTitle } from "./connections.logic.ts";
import { answerLines, asksToReconnect, hasFields } from "./dynamicCard.logic.ts";
import { plainLine, plainMarkdown } from "./markdown.logic.ts";
import {
  type AppState,
  type BotState,
  type Card,
  type CardAnswer,
  type CardState,
  type ChatItem,
  type ChatItemOf,
  HUMAN,
  type NoteHandoff,
  type Quote,
  type Reaction,
  type Step,
} from "./protocol.ts";
import { ownWords } from "./questions.logic.ts";
import { withThreadTitles } from "./t3Links.logic.ts";

export function stepsLine(steps: readonly Step[]): string {
  const titles = steps.map((s) => s.title.trim()).filter(Boolean);
  if (titles.length === 0) return "Working";
  const lower = (t: string) => (/^[A-Z][a-z]/.test(t) ? t[0]!.toLowerCase() + t.slice(1) : t);
  if (titles.length <= 2) return titles.map((t, i) => (i === 0 ? t : lower(t))).join(", ");
  return `${titles[0]}, ${lower(titles.at(-1)!)} and ${titles.length - 2} more`;
}

export function pickedText(card: Extract<Card, { type: "question" }>, key: string): string {
  return `${key}. ${card.options.find((o) => o.key === key)?.label ?? ""}`;
}

export function needsHim(card: Card): boolean {
  if (card.type === "watch" || card.type === "webhook-secret") return false;
  return card.type !== "dynamic" || hasFields(card) || asksToReconnect(card);
}

export function cardAsked(card: Card): string {
  if (card.type === "question") return card.prompt;
  if (card.type === "approval") return card.title;
  if (card.type === "dynamic") return card.title;
  if (card.type === "connect") return connectTitle(card);
  if (card.type === "blocked") return card.reason;
  if (card.type === "watch") return card.note;
  if (card.type === "webhook-secret") return "Webhook setup";
  if (card.type === "phone-access") return `Phone: ${card.action}`;
  return `Sign-in on ${card.host}`;
}

export function openRequests(cards: AppState["cards"], botId: string): CardState[] {
  return Object.values(cards)
    .filter((c) => c.botId === botId && c.status === "open" && needsHim(c.card))
    .sort((a, b) => b.postedSeq - a.postedSeq);
}

export function cardOutcome(card: Card, answer: CardAnswer | null): string {
  if (!answer) return needsHim(card) ? "still open" : "shown";
  if (answer.type === "handled" && answer.outcome)
    return answer.outcome === "finished"
      ? "user reported finishing the browser step, verify before continuing"
      : "user is still stuck";
  const words = ownWords(card, answer);
  if (words) return `answered: ${words}`;
  if (answer.type === "values" && card.type === "dynamic")
    return `answered: ${answerLines(card, answer.values)
      .map((l) => `${l.label}: ${l.text}`)
      .join("; ")}`;
  return `answered: ${answer.type}`;
}

export function needsFingerprint(card: Extract<Card, { type: "approval" }>): boolean {
  return card.action === "pay" || card.action === "submit";
}

export const STAMP_GAP_MS = 3_600_000;

export type Stamp = { day: string; time: string };

export function stampLabel(at: number, now: number): Stamp {
  const d = new Date(at);
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(/\s/g, " ");
  const day = (t: number) => new Date(t).toDateString();
  if (day(at) === day(now)) return { day: "Today", time };
  if (day(at) === day(now - 86_400_000)) return { day: "Yesterday", time };
  if (now - at < 6 * 86_400_000) return { day: d.toLocaleDateString("en-US", { weekday: "long" }), time };
  return {
    day: d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }),
    time: `at ${time}`,
  };
}

export type Receipt = { id: string; label: "Delivered" | "Read" };

export function receipt(s: BotState): Receipt | null {
  for (let index = s.items.length - 1; index >= 0; index--) {
    const mine = s.items[index]!;
    if (mine.kind !== "user") continue;
    if (mine.spoken) return null;
    const answered = s.items
      .slice(index + 1)
      .some((later) => later.kind === "bot" || later.kind === "steps" || later.kind === "card");
    const picked = (s.turn !== null && s.turn.startedAt >= mine.at) || (s.heardAt ?? -1) >= mine.at;
    return { id: mine.id, label: answered || picked ? "Read" : "Delivered" };
  }
  return null;
}

export const LATE_AFTER_MS = 1800;

export type Unsent = {
  id: string;
  text: string;
  paths: string[];
  status: "sending" | "rejected";
  error?: string;
};

export function unsentLine(message: Pick<Unsent, "status" | "error">, late: boolean): string | null {
  if (message.status === "sending") return late ? "Not delivered yet" : null;
  return message.error ? `Not delivered. ${message.error}` : "Not delivered";
}

export function timeLabel(at: number, now: number): string {
  const { day, time } = stampLabel(at, now);
  if (day === "Today") return time;
  if (now - at < 6 * 86_400_000 || day === "Yesterday") return day;
  return new Date(at).toLocaleDateString("en-US", { month: "numeric", day: "numeric", year: "2-digit" });
}

export const TAPBACKS = ["❤️", "👍", "👎", "😂", "‼️", "❓"] as const;

export const MORE_EMOJI = [
  "🔥",
  "🎉",
  "🙏",
  "👀",
  "💯",
  "✅",
  "😮",
  "😢",
  "🤔",
  "😅",
  "🙌",
  "👏",
  "💪",
  "🤝",
  "⭐",
  "🚀",
  "😍",
  "😬",
  "🫡",
  "🥲",
  "😴",
  "🤯",
  "❌",
  "⏰",
] as const;

export const QUOTE_CHARS = 160;

export type Talk = Extract<ChatItem, { kind: "user" | "bot" }>;

export const isTalk = (item: ChatItem | undefined): item is Talk => item?.kind === "user" || item?.kind === "bot";

export function talkText(item: Talk): string {
  if (item.kind === "bot" && item.voiceNote) return `Voice note: ${item.text}`;
  if (item.kind !== "user") return item.text;
  if (item.voiceNote) return `Voice message: ${item.text}`;
  const said = withThreadTitles(item.text);
  if (!item.attachments?.length) return said;
  const names = item.attachments.map((a) => a.path.split("/").at(-1)).join(", ");
  return [said, `📎 ${names}`].filter(Boolean).join("\n");
}

export function quoteOf(item: Talk): Quote {
  const full = talkText(item);
  const lines = full.split("\n").filter((l) => l.trim());
  const first = plainLine(full);
  const text =
    first.length > QUOTE_CHARS ? `${first.slice(0, QUOTE_CHARS - 1)}…` : lines.length > 1 ? `${first} …` : first;
  return { id: item.id, from: item.kind === "user" ? HUMAN : item.botId, text };
}

export function quoteSelection(item: Talk, selection: string): Quote | null {
  const text = selection.replace(/\s+/gu, " ").trim();
  if (!text || text.length > 2000) return null;
  const original = item.kind === "user" ? item.text : plainMarkdown(item.text);
  if (!original.replace(/\s+/gu, " ").includes(text)) return null;
  return { id: item.id, from: item.kind === "user" ? HUMAN : item.botId, text, excerpt: true };
}

export function replyLabel(by: string, from: string): string {
  const who = by === HUMAN ? "You" : by;
  if (from === by) return `${who} replied to ${by === HUMAN ? "yourself" : "itself"}`;
  return `${who} replied to ${from === HUMAN ? "you" : from}`;
}

export type ReactionGroup = { emoji: string; count: number; mine: boolean };

export function reactionGroups(reactions: readonly Reaction[] | undefined): ReactionGroup[] {
  const groups: ReactionGroup[] = [];
  for (const r of [...(reactions ?? [])].sort((a, b) => a.at - b.at)) {
    const group = groups.find((g) => g.emoji === r.emoji);
    if (group) {
      group.count++;
      group.mine ||= r.by === HUMAN;
    } else groups.push({ emoji: r.emoji, count: 1, mine: r.by === HUMAN });
  }
  return groups;
}

export const myReaction = (item: Talk) => item.reactions?.find((r) => r.by === HUMAN)?.emoji ?? null;

export function showsAsNew(item: ChatItem) {
  if (item.kind === "user") return false;
  if (item.kind === "bot") return !item.spoken && !foldedIntoCall(item);
  if (item.kind === "call") return !item.assistant && callOver(item);
  if (item.kind === "steps") return false;
  if (item.kind === "note") return item.handoff?.role !== "asked";
  if (item.kind === "card") {
    if (item.card.type === "watch") return false;
    if (item.answer) return item.card.type === "dynamic" && item.answer.type === "values";
  }
  return true;
}

export function firstUnread(items: readonly ChatItem[], readAt: number): string | null {
  if (!readAt) return null;
  const first = items.find((i) => i.at > readAt && showsAsNew(i));
  return first ? first.id : null;
}

export const AWAY_MS = 3_600_000;

export function newSince(items: readonly ChatItem[], readAt: number, now: number): string | null {
  const id = firstUnread(items, readAt);
  const first = items.find((item) => item.id === id);
  return first && now - first.at >= AWAY_MS ? id : null;
}

export const isUnread = ({ items, readAt = 0 }: BotState) => firstUnread(items, readAt) !== null;

export function unreadMark(items: readonly ChatItem[]): number | null {
  const last = items.findLast(showsAsNew);
  return last ? last.at - 1 : null;
}

export const DOING: Record<Exclude<Step["kind"], "think">, string> = {
  browse: "Looking through a page",
  search: "Looking things up",
  command: "Running a command",
  edit: "Editing a file",
  tool: "Using one of its tools",
  you: "Getting on with it",
};

const THINKING = ["Thinking it over", "Thinking it through", "Working it out"] as const;

function thinkingLine(s: BotState): string {
  const since = s.turn?.startedAt ?? 0;
  const steps = s.items.reduce((n, i) => n + (i.kind === "steps" && i.at >= since ? i.steps.length : 0), 0);
  return THINKING[steps % THINKING.length]!;
}

export function openHandoffs(s: BotState, role: NoteHandoff["role"]): string[] {
  const names = s.items.flatMap((i) =>
    i.kind === "note" && i.handoff?.role === role && handoffOpen(i.handoff) ? [i.handoff.name] : [],
  );
  return [...new Set(names)];
}

export const handoffOpen = (h: NoteHandoff) => !h.messageOnly && !h.answered && !h.closed;

export function handoffLine(h: NoteHandoff, name: string): { lead: string; tail: string; live: boolean; wait: string } {
  const asked = h.role === "asked";
  if (h.messageOnly)
    return { lead: asked ? "Sent a note to" : "Note from", tail: "", live: false, wait: "No answer requested" };
  if (h.closed === "removed")
    return { lead: "Conversation with", tail: "closed", live: false, wait: "One of these bots was removed." };
  if (h.closed)
    return {
      lead: asked ? "" : "Didn't answer",
      tail: asked ? "didn't answer" : "",
      live: false,
      wait:
        h.closed === "stopped"
          ? `You stopped ${asked ? name : "this"} before it answered`
          : `${asked ? `${name} didn't answer` : "Didn't answer"}, even after a reminder`,
    };
  if (h.answered) return { lead: asked ? "Talked to" : "Helped", tail: "", live: false, wait: "" };
  return {
    lead: asked ? "Talking to" : "Helping",
    tail: "",
    live: true,
    wait: asked ? `Waiting for ${name}` : "Still on it",
  };
}

export const andList = (list: readonly string[]) =>
  list.length <= 1 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;

export function activity(s: BotState, typing: boolean): string | null {
  if (s.meeting?.status === "live") return "In meeting";
  if (s.bot.paused) return "Paused";
  if (!s.turn) {
    if (s.works?.length)
      return s.works.length === 1
        ? s.works[0]?.stopping
          ? "Stopping a helper…"
          : "1 helper working…"
        : `${s.works.length} helpers working…`;
    const asking = openHandoffs(s, "asked");
    return asking.length ? `Talking to ${andList(asking)}…` : null;
  }
  const last = s.items.at(-1);
  if (last?.kind === "card" && last.answer === null && needsHim(last.card)) return null;
  if (typing) return "Typing…";
  if (last?.kind === "card" && last.card.type === "watch" && !last.answer) return `${DOING.browse}…`;
  if (last?.kind === "steps" && last.open && last.at >= s.turn.startedAt) {
    const step = last.steps.at(-1);
    if (step && step.kind !== "think") return `${DOING[step.kind]}…`;
  }
  return s.works?.length ? "Working with a helper…" : `${thinkingLine(s)}…`;
}

export function routineLabel(item: Pick<ChatItemOf<"bot">, "routine" | "routines">): string {
  const more = (item.routines?.length ?? 0) - 1;
  return more > 0 ? `${item.routine} +${more}` : (item.routine ?? "");
}
