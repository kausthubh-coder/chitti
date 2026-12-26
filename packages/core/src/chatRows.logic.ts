import { approvalGroups } from "./approvalGroup.logic.ts";
import { callOver, foldedIntoCall, voiceSession } from "./call.logic.ts";
import {
  handoffOpen,
  isTalk,
  needsHim,
  openRequests,
  pickedText,
  STAMP_GAP_MS,
  type Stamp,
  stampLabel,
  type Talk,
} from "./chat.logic.ts";
import { addUpLists } from "./jobList.logic.ts";
import type { AppState, BotState, CardState, ChatItem, ChatItemOf, JobList, NoteHandoff, Step } from "./protocol.ts";
import { openQuestions } from "./questions.logic.ts";
import { askedText, replyToAll, settled } from "./settled.logic.ts";

type CardItem = ChatItemOf<"card">;
export type Quiet = Exclude<ChatItem, Talk>;

export type Did = { steps: Step[]; handoffs: NoteHandoff[] };

const sameStep = (a: Step, b: Step) => a.at === b.at && a.title === b.title && a.kind === b.kind && a.host === b.host;

export const sameDid = (a: Did | null, b: Did | null) =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.steps.length === b.steps.length &&
    a.handoffs.length === b.handoffs.length &&
    a.steps.every((step, i) => sameStep(step, b.steps[i]!)) &&
    a.handoffs.every((handoff, i) => handoff === b.handoffs[i]));

export type ChatRow =
  | { type: "stamp"; id: string; stamp: Stamp }
  | { type: "talk"; id: string; item: Talk; first: boolean; last: boolean; did: Did | null }
  | { type: "asked"; id: string; item: CardItem; text: string; first: boolean; last: boolean; late: boolean }
  | { type: "thing"; id: string; items: CardItem[]; late: boolean }
  | { type: "reply"; id: string; items: CardItem[]; text: string; first: boolean; last: boolean; newest: boolean }
  | { type: "list"; id: string; list: JobList }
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

function hides(item: ChatItem, picked: ReadonlySet<string>): boolean {
  switch (item.kind) {
    case "call":
      return item.assistant ? voiceSession(item) === null : !callOver(item);
    case "user":
      return Boolean(item.spoken) || (item.privateToChat === true && picked.has(item.text));
    case "bot":
      return Boolean(item.spoken) || foldedIntoCall(item);
    case "steps":
      return true;
    case "note":
      return item.handoff?.role === "asked";
    case "card":
      if (item.card.type === "watch" || item.closed?.status === "superseded") return true;
      return needsHim(item.card) && settled(item) === null;
    default:
      return false;
  }
}

const speaker = (row: ChatRow | undefined) => {
  if (row?.type === "talk") return row.item.kind;
  if (row?.type === "asked") return "bot";
  return row?.type === "reply" ? "user" : null;
};

export function chatRows(s: BotState, now: number): { rows: ChatRow[]; working: Did } {
  const rows: ChatRow[] = [];
  const picked = new Set(
    s.items.flatMap((item) =>
      item.kind === "card" && item.card.type === "question" && item.answer?.type === "option"
        ? [pickedText(item.card, item.answer.key)]
        : [],
    ),
  );
  const say = (row: Extract<ChatRow, { type: "talk" | "asked" | "reply" }>) => {
    const last = rows.at(-1);
    if (last && "last" in last && speaker(last) === speaker(row)) {
      last.last = false;
      row.first = false;
    }
    rows.push(row);
  };
  let previous: ChatItem | null = null;
  let did: Did = { steps: [], handoffs: [] };
  const take = () => {
    const taken = did.steps.length || did.handoffs.length ? did : null;
    did = { steps: [], handoffs: [] };
    return taken;
  };
  const ordered = inChatOrder(s.items);
  const ended = addUpLists(s.lists ?? [])
    .filter(({ endedAt }) => endedAt && ordered[0] && endedAt >= placedAt(ordered[0]))
    .sort((a, b) => a.endedAt! - b.endedAt!);
  const showLists = (before: number) => {
    while (ended[0] && ended[0].endedAt! < before) {
      const list = ended.shift()!;
      rows.push({ type: "list", id: `list-${list.id}`, list });
    }
  };
  for (const item of ordered) {
    showLists(placedAt(item));
    if (item.kind === "steps")
      did.steps.push(
        ...item.steps
          .filter((step) => step.kind !== "you" && step.kind !== "think")
          .map((step) => ({ ...step, at: step.at ?? item.at })),
      );
    if (item.kind === "note" && item.handoff?.role === "asked") did.handoffs.push(item.handoff);
    if (item.kind === "bot" && foldedIntoCall(item)) take();
    if (hides(item, picked)) continue;
    const at = placedAt(item);
    const { id } = item;
    if (
      !previous ||
      at - placedAt(previous) >= STAMP_GAP_MS ||
      new Date(placedAt(previous)).toDateString() !== new Date(at).toDateString()
    )
      rows.push({ type: "stamp", id: `stamp-${id}`, stamp: stampLabel(at, now) });
    const last = rows.at(-1);
    const result = item.kind === "card" && needsHim(item.card) ? settled(item) : null;
    if (isTalk(item)) {
      say({ type: "talk", id, item, first: true, last: true, did: item.kind === "bot" ? take() : null });
    } else if (item.kind === "card" && result) {
      const command = item.closed?.commandId;
      const together = command && last?.type === "reply" && last.items[0]!.closed?.commandId === command ? last : null;
      if (together) rows.pop();
      const before = rows.at(-1);
      const asked = askedText(item);
      if (!result.thing && (asked || result.late))
        say({
          type: "asked",
          id,
          item,
          text: asked || "I asked you something here.",
          first: true,
          last: true,
          late: result.late,
        });
      else if (result.thing && together && before?.type === "thing") before.items.push(item);
      else if (result.thing) rows.push({ type: "thing", id, items: [item], late: result.late });
      const items = [...(together?.items ?? []), item];
      if (result.reply !== null)
        say({
          type: "reply",
          id: `reply-${items[0]!.id}`,
          items,
          text: replyToAll(items),
          first: true,
          last: true,
          newest: false,
        });
    } else rows.push({ type: "item", id, item });
    previous = item;
  }
  showLists(Number.POSITIVE_INFINITY);
  const newest = rows.findLast((row) => speaker(row) === "user");
  if (newest?.type === "reply") newest.newest = true;
  if (s.turn) {
    const { startedAt } = s.turn;
    return { rows, working: { ...did, steps: did.steps.filter((step) => step.at! >= startedAt) } };
  }
  const working = { steps: [], handoffs: did.handoffs.filter(handoffOpen) };
  const spoke = rows.findLast((row) => row.type === "talk" && row.item.kind === "bot");
  if (spoke?.type === "talk")
    spoke.did =
      did.steps.length || did.handoffs.length
        ? {
            steps: [...(spoke.did?.steps ?? []), ...did.steps],
            handoffs: [...(spoke.did?.handoffs ?? []), ...did.handoffs],
          }
        : spoke.did;
  return { rows, working };
}

export type OpenAsk = { id: string; key: string | null; cards: CardState[]; questions?: true };

const newestIn = ({ cards }: OpenAsk) => Math.max(...cards.map(({ postedSeq }) => postedSeq));

export function openAsks(state: AppState, botId: string): OpenAsk[] {
  const groups = approvalGroups(state, botId);
  const grouped = new Set(groups.flatMap((group) => group.cards.map((card) => card.id)));
  const questions = openQuestions(state, botId);
  for (const { id } of questions) grouped.add(id);
  const single = openRequests(state.cards, botId).filter((card) => !grouped.has(card.id));
  return [
    ...groups.map(({ key, part, cards }) => ({ id: `${key}:${part}`, key, cards })),
    ...(questions.length ? [{ id: "questions", key: null, cards: questions, questions: true as const }] : []),
    ...single.map((card) => ({ id: card.id, key: null, cards: [card] })),
  ].sort((a, b) => newestIn(a) - newestIn(b));
}

const newestAsk = ({ asks }: { asks: OpenAsk[] }) => Math.max(0, ...asks.map(newestIn));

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
