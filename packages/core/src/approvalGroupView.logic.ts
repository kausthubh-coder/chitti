import { type ApprovalGroup, approvalGroupKey, approvalGroups } from "./approvalGroup.logic.ts";
import type { AppState, CardState } from "./protocol.ts";

export type ChatApprovalGroup = ApprovalGroup & { shown: string[] };

export function chatApprovalGroups(state: AppState, botId: string, previous: ChatApprovalGroup[]): ChatApprovalGroup[] {
  const groups = approvalGroups(state, botId).map((group) => ({
    ...group,
    shown:
      previous.find(({ key, part }) => key === group.key && part === group.part)?.shown ??
      group.cards.map(({ id }) => id),
  }));
  const grouped = new Set(groups.flatMap((group) => group.cards.map((card) => card.id)));
  for (const group of previous) {
    if (group.botId !== botId || groups.some(({ key, part }) => key === group.key && part === group.part)) continue;
    const remaining = group.cards
      .filter(({ id }) => group.shown.includes(id) && !grouped.has(id))
      .map(({ id }) => state.cards[id])
      .filter((card): card is CardState => card !== undefined && approvalGroupKey(card) === group.key);
    if (remaining.length === 1) {
      groups.push({ ...group, cards: remaining });
      grouped.add(remaining[0]!.id);
    }
  }
  return groups;
}

export function groupTitle(cards: readonly Pick<CardState, "card">[], botName: string): string {
  const first = cards[0]?.card;
  const n = cards.length;
  if (first?.type === "approval" && first.about?.kind === "email") return `${botName} wants to send ${n} emails`;
  if (first?.type === "approval" && first.action === "send") return `${botName} wants to send ${n} things`;
  return `${botName} wants your OK for ${n} things`;
}

export function groupAccountLabel(cards: readonly CardState[]): string | null {
  const first = cards[0]?.card;
  if (first?.type !== "approval") return null;
  if (first.about?.kind === "email") return first.about.email.from;
  return first.rows.find(([label]) => label === "Account")?.[1] ?? null;
}

export function leftGroupReason(card: CardState | undefined): string {
  if (!card) return "Gone";
  if (card.status === "open") return card.heldBy ? "You took over the screen for this one" : "Changed, so it's out";
  if (card.status === "superseded") return "Changed, so it's out";
  if (card.status === "expired") return "Timed out";
  if (card.status === "withdrawn") return "The bot stopped asking";
  const answer = card.close?.answer?.type;
  const where =
    card.close?.via === "notification" ? " from a notification" : card.close?.via === "call" ? " on a call" : "";
  if (answer === "approve") return `You approved this one${where}`;
  if (answer === "decline") return `You said no to this one${where}`;
  return "Answered";
}

export function droppedFromGroup(state: AppState, itemIds: readonly string[], commandId: string): string[] {
  return itemIds.filter((id) => state.cards?.[id]?.close?.commandId !== commandId);
}
