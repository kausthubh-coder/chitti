import { handoffOpen } from "./chat.logic.ts";
import type { AppState, BotState, ChatItem, ChittiEvent, RestView } from "./protocol.ts";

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

export function withChat(state: AppState, chat: BotState): AppState {
  if (!state.bots[chat.bot.id]) return state;
  return { ...state, bots: { ...state.bots, [chat.bot.id]: chat } };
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
    case "rule.set":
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
