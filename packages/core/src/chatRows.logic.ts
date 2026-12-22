import { approvalGroups } from "./approvalGroup.logic.ts";
import { callOver, voiceSession } from "./call.logic.ts";
import {
  isTalk,
  needsHim,
  openRequests,
  pickedText,
  STAMP_GAP_MS,
  type Stamp,
  stampLabel,
  type Talk,
} from "./chat.logic.ts";
import type { AppState, BotState, CardState, ChatItem, ChatItemOf, Step } from "./protocol.ts";

type CardItem = ChatItemOf<"card">;
export type Quiet = Exclude<ChatItem, Talk>;

export type ChatRow =
  | { type: "stamp"; id: string; stamp: Stamp }
  | { type: "talk"; id: string; item: Talk; first: boolean; last: boolean }
  | { type: "worked"; id: string; steps: Step[]; ms: number }
  | { type: "settled"; id: string; items: CardItem[] }
  | { type: "item"; id: string; item: Quiet };

const MINUTE = 60_000;

const placedAt = (item: ChatItem) => (item.kind === "card" && item.closed ? item.closed.at : item.at);

function inChatOrder(items: readonly ChatItem[]): ChatItem[] {
  const moved = items.filter((item) => placedAt(item) > item.at).sort((a, b) => placedAt(a) - placedAt(b));
  const ordered: ChatItem[] = [];
  for (const item of items) {
    if (placedAt(item) > item.at) continue;
    while (moved.length && placedAt(moved[0]!) < item.at) ordered.push(moved.shift()!);
    ordered.push(item);
  }
  return [...ordered, ...moved];
}

const ANSWER_NOTE = /^You (approved|said no)\b/;

function hides(item: ChatItem, picked: ReadonlySet<string>): boolean {
  switch (item.kind) {
    case "call":
      return item.assistant ? voiceSession(item) === null : !callOver(item);
    case "user":
      return Boolean(item.spoken) || (item.privateToChat === true && picked.has(item.text));
    case "bot":
      return Boolean(item.spoken);
    case "steps":
      return !item.steps.some((step) => step.kind === "you" && !ANSWER_NOTE.test(step.title));
    case "card":
      if (item.card.type === "watch" || item.closed?.status === "superseded") return true;
      if (!needsHim(item.card)) return false;
      return (
        item.answer === null || (item.answer.type === "dismissed" && (!item.closed || item.closed.why === "legacy"))
      );
    default:
      return false;
  }
}

export function chatRows(s: BotState, now: number): { rows: ChatRow[]; working: Step[] } {
  const rows: ChatRow[] = [];
  const picked = new Set(
    s.items.flatMap((item) =>
      item.kind === "card" && item.card.type === "question" && item.answer?.type === "option"
        ? [pickedText(item.card, item.answer.key)]
        : [],
    ),
  );
  let previous: ChatItem | null = null;
  let steps: Step[] = [];
  let since = 0;
  const finish = (end: number) => {
    if (steps.length && end - since >= MINUTE)
      rows.push({ type: "worked", id: `worked-${steps[0]!.at}`, steps, ms: end - since });
    steps = [];
  };
  for (const item of inChatOrder(s.items)) {
    if (item.kind === "steps") {
      const did = item.steps.filter((step) => step.kind !== "you" && step.kind !== "think");
      if (did.length && !steps.length)
        since = previous?.kind === "user" || previous?.kind === "card" ? placedAt(previous) : item.at;
      steps.push(...did.map((step) => ({ ...step, at: step.at ?? item.at })));
    }
    if (hides(item, picked)) continue;
    const at = placedAt(item);
    const stamped =
      !previous ||
      at - placedAt(previous) >= STAMP_GAP_MS ||
      new Date(placedAt(previous)).toDateString() !== new Date(at).toDateString();
    if (stamped) {
      if (item.kind === "user") finish(steps.at(-1)?.at ?? 0);
      rows.push({ type: "stamp", id: `stamp-${item.id}`, stamp: stampLabel(at, now) });
    }
    if (item.kind !== "user" && item.kind !== "steps") finish(at);
    const last = rows.at(-1);
    if (isTalk(item)) {
      const run = last?.type === "talk" && last.item.kind === item.kind;
      if (run) last.last = false;
      rows.push({ type: "talk", id: item.id, item, first: !run, last: true });
    } else if (item.kind === "card" && item.answer) {
      const command = item.closed?.commandId;
      if (command && last?.type === "settled" && last.items[0]!.closed?.commandId === command) last.items.push(item);
      else rows.push({ type: "settled", id: item.id, items: [item] });
    } else rows.push({ type: "item", id: item.id, item });
    previous = item;
  }
  if (s.turn) {
    const { startedAt } = s.turn;
    return { rows, working: steps.filter((step) => step.at! >= startedAt) };
  }
  finish(steps.at(-1)?.at ?? 0);
  return { rows, working: [] };
}

export type OpenAsk = { id: string; key: string | null; cards: CardState[] };

export function openAsks(state: AppState, botId: string): OpenAsk[] {
  const groups = approvalGroups(state, botId);
  const grouped = new Set(groups.flatMap((group) => group.cards.map((card) => card.id)));
  const single = openRequests(state.cards, botId).filter((card) => !grouped.has(card.id));
  return [
    ...groups.map(({ key, part, cards }) => ({ id: `${key}:${part}`, key, cards })),
    ...single.map((card) => ({ id: card.id, key: null, cards: [card] })),
  ].sort((a, b) => a.cards.at(-1)!.postedSeq - b.cards.at(-1)!.postedSeq);
}

const newestAsk = ({ asks }: { asks: OpenAsk[] }) => asks.at(-1)?.cards.at(-1)?.postedSeq ?? 0;

export function waitingBots(state: AppState): { s: BotState; asks: OpenAsk[] }[] {
  return Object.values(state.bots)
    .map((s) => ({ s, asks: openAsks(state, s.bot.id) }))
    .filter(({ asks }) => asks.length)
    .sort((a, b) => newestAsk(b) - newestAsk(a));
}

export type StepRow = { title: string; count: number; at: number };

export function stepRows(steps: readonly Step[]): StepRow[] {
  const rows: StepRow[] = [];
  for (const step of steps) {
    const title = step.host ? `${step.title} on ${step.host}` : step.title;
    const last = rows.at(-1);
    if (last?.title === title) {
      last.count++;
      last.at = step.at ?? last.at;
    } else rows.push({ title, count: 1, at: step.at ?? 0 });
  }
  return rows;
}

export function lasted(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / MINUTE));
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return rest ? `${Math.floor(minutes / 60)} h ${rest} min` : `${minutes / 60} h`;
}
