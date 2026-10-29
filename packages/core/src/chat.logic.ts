import { plainLine } from "./markdown.logic.ts";
import { type BotState, type Card, type ChatItem, HUMAN, type Quote, type Reaction, type Step } from "./protocol.ts";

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

export function needsFingerprint(card: Extract<Card, { type: "approval" }>): boolean {
  return card.action === "pay" || card.action === "submit";
}

export type DayGroup<T> = { label: string; items: T[] };

export function dayLabel(at: number, now: number): string {
  const day = (t: number) => new Date(t).toDateString();
  if (day(at) === day(now)) return "Today";
  if (day(at) === day(now - 86_400_000)) return "Yesterday";
  return new Date(at).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

export function timeLabel(at: number, now: number): string {
  if (now - at < 60_000) return "now";
  const d = new Date(at);
  if (d.toDateString() === new Date(now).toDateString())
    return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(/\s?[AP]M$/, "");
  if (now - at < 6 * 86_400_000) return d.toLocaleDateString("en-US", { weekday: "short" });
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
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
  if (item.kind !== "user" || !item.attachments?.length) return item.text;
  const names = item.attachments.map((a) => a.path.split("/").at(-1)).join(", ");
  return [item.text, `📎 ${names}`].filter(Boolean).join("\n");
}

export function quoteOf(item: Talk): Quote {
  const full = talkText(item);
  const lines = full.split("\n").filter((l) => l.trim());
  const first = plainLine(full);
  const text =
    first.length > QUOTE_CHARS ? `${first.slice(0, QUOTE_CHARS - 1)}…` : lines.length > 1 ? `${first} …` : first;
  return { id: item.id, from: item.kind === "user" ? HUMAN : item.botId, text };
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

export function firstUnread(items: readonly ChatItem[], readAt: number): string | null {
  if (!readAt) return null;
  const first = items.find((i) => i.at > readAt && i.kind !== "user");
  return first ? first.id : null;
}

const DOING: Record<Step["kind"], string> = {
  browse: "browsing",
  search: "searching",
  command: "running a command",
  edit: "writing",
  tool: "working",
  think: "thinking",
  you: "working",
};

export function activity(s: BotState, typing: boolean): string | null {
  if (!s.turn) return null;
  const last = s.items.at(-1);
  if (last?.kind === "card" && last.answer === null && last.card.type !== "watch") return null;
  if (typing) return "typing…";
  if (last?.kind === "card" && last.card.type === "watch" && !last.answer) return "browsing…";
  if (last?.kind === "steps" && last.open && last.at >= s.turn.startedAt) {
    const step = last.steps.at(-1);
    if (step) return `${DOING[step.kind]}…`;
  }
  return s.works?.length ? "working…" : "thinking…";
}
