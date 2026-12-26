import { handoffOpen } from "./chat.logic.ts";
import type { AppState, BotState, CardState, ChatAnswer, ChatItem, ChittiEvent, RestView } from "./protocol.ts";
import { ITEMS_KEPT } from "./state.logic.ts";

const ITEMS_SAVED = 40;
const LATEST_KINDS = ["bot", "user", "steps", "error", "card", "note", "call"] as const;

function staysInSummary(s: BotState, item: ChatItem) {
  if (item.kind === "card") return item.answer === null;
  if (item.kind === "call") return item.id === s.call?.id;
  if (item.kind === "steps") return item.open;
  if (item.kind === "note") return item.handoff !== undefined && handoffOpen(item.handoff);
  return false;
}

export function summaryItems(s: BotState): ChatItem[] {
  const latest = new Set<string>();
  for (const kind of LATEST_KINDS) {
    const item = s.items.findLast((i) => i.kind === kind);
    if (item) latest.add(item.id);
  }
  return s.items.filter((item) => latest.has(item.id) || staysInSummary(s, item));
}

export function summaryState(state: AppState, open?: string): AppState {
  const bots: Record<string, BotState> = {};
  for (const [id, s] of Object.entries(state.bots))
    bots[id] = id === open ? s : { ...s, items: summaryItems(s), partial: true };
  return { ...state, bots };
}

const cardsThat = (state: AppState, stay: (card: CardState) => boolean) =>
  Object.fromEntries(Object.entries(state.cards).filter(([, card]) => stay(card)));

function withoutFinishedWork(s: BotState): BotState {
  const { recentWork: _finished, ...rest } = s;
  return rest;
}

export function firstAnswer(state: AppState): AppState {
  const { bots, ...rest } = summaryState(state);
  return {
    ...rest,
    bots: Object.fromEntries(Object.entries(bots).map(([id, s]) => [id, withoutFinishedWork(s)])),
    cards: cardsThat(state, ({ status }) => status === "open"),
  };
}

export function chatAnswer(state: AppState, botId: string): ChatAnswer | undefined {
  const s = state.bots[botId];
  if (!s) return;
  const shown = new Map(s.items.map((item) => [item.id, item]));
  const cards = Object.values(state.cards).flatMap((saved) => {
    if (saved.botId !== botId) return [];
    const item = shown.get(saved.id);
    const { card, ...record } = saved;
    return [[saved.id, item?.kind === "card" && item.card === card ? record : saved] as const];
  });
  return { bot: withoutFinishedWork(s), cards: Object.fromEntries(cards) };
}

function savedItems(s: BotState, saved?: BotState): ChatItem[] {
  const settled =
    s.partial && saved?.bot.createdAt === s.bot.createdAt
      ? saved.items.filter((item) => !staysInSummary(saved, item) && !s.items.some(({ id }) => id === item.id))
      : [];
  const latest = new Set(summaryItems(s));
  const items = [...settled, ...s.items].sort((a, b) => a.at - b.at);
  return items.filter((item, index) => latest.has(item) || index >= items.length - ITEMS_SAVED);
}

export function listToKeep(state: AppState, saved?: AppState | null): AppState {
  const cards = cardsThat(state, ({ status }) => status === "open");
  const bots: Record<string, BotState> = {};
  for (const [id, s] of Object.entries(state.bots))
    bots[id] = { ...s, items: savedItems(s, saved?.bots[id]), partial: true };
  return { ...state, bots, cards, memory: {}, activity: [] };
}

export function withChat(state: AppState, { bot, cards = {} }: ChatAnswer): AppState {
  if (!state.bots[bot.bot.id]) return state;
  const shown = new Map(bot.items.map((item) => [item.id, item]));
  const whole = Object.values(cards).flatMap(({ card, ...record }): CardState[] => {
    const item = shown.get(record.id);
    const asked = card ?? (item?.kind === "card" ? item.card : undefined);
    return asked ? [{ ...record, card: asked }] : [];
  });
  return {
    ...state,
    bots: { ...state.bots, [bot.bot.id]: bot },
    cards: { ...state.cards, ...Object.fromEntries(whole.map((card) => [card.id, card])) },
  };
}

export const PAST_GAP = "past-gap";

export type Past = { botId: string; itemId: string; items: ChatItem[] };

export function isLoaded(s: BotState, itemId: string): boolean {
  const at = s.items.findIndex(({ id }) => id === itemId);
  if (at < 0) return false;
  const strandedCall = s.items.length >= ITEMS_KEPT && s.items.slice(0, at + 1).every(({ kind }) => kind === "call");
  return !strandedCall;
}

export function withPast(state: AppState, past: Past | null): AppState {
  const s = past && state.bots[past.botId];
  if (!s || s.partial) return state;
  const loaded = new Map(s.items.map((item) => [item.id, item]));
  if (isLoaded(s, past.itemId)) return state;
  const found = new Set(past.items.map(({ id }) => id));
  const first = past.items[0]?.at ?? 0;
  const rest = s.items.filter(({ id }) => !found.has(id));
  const isEarlierCall = (item: ChatItem) => item.kind === "call" && item.at < first;
  const gap: ChatItem = {
    kind: "note",
    id: PAST_GAP,
    botId: past.botId,
    at: past.items.at(-1)?.at ?? 0,
    text: "Some messages in between aren't shown",
  };
  const items = [
    ...rest.filter(isEarlierCall),
    ...past.items.map((item) => loaded.get(item.id) ?? item),
    ...(s.items.some(({ id, kind }) => kind !== "call" && found.has(id)) ? [] : [gap]),
    ...rest.filter((item) => !isEarlierCall(item)),
  ];
  return withChat(state, { bot: { ...s, items } });
}

export function compactCatchup(events: ChittiEvent[]): ChittiEvent[] {
  const lastSteps = new Map<string, number>();
  for (const event of events) if (event.type === "steps.updated") lastSteps.set(event.itemId, event.seq);
  return events.filter((event) => event.type !== "steps.updated" || lastSteps.get(event.itemId) === event.seq);
}

export function viewsChangedBy(event: ChittiEvent): RestView[] {
  switch (event.type) {
    case "card.answered":
      return event.answer.type === "approve" || event.answer.type === "decline" ? ["approvals"] : [];
    case "card.closed":
      return event.close.status === "answered" &&
        (event.close.answer?.type === "approve" || event.close.answer?.type === "decline")
        ? ["approvals"]
        : [];
    case "subscriptions.changed":
      return ["subscriptions", "usage"];
    case "bot.deleted":
      return ["approvals", "connections", "signIns"];
    case "account.health":
    case "account.removed":
    case "account.named":
    case "rule.saved":
    case "rule.removed":
    case "login.access":
    case "site.signIn":
    case "bot.created":
      return ["connections"];
    case "bot.updated":
      return event.patch.apps === undefined ? [] : ["connections"];
    case "device.registered":
    case "device.removed":
      return ["devices"];
    case "turn.started":
    case "turn.ended":
    case "work.started":
    case "work.ended":
      return ["usage"];
    default:
      return [];
  }
}
