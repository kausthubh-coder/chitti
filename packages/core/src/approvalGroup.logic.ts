import type { ApprovalCard, AppState, CardState, CloseSurface } from "./protocol.ts";

const GROUPED_ACTIONS = new Set<ApprovalCard["action"]>(["send", "other"]);
const GROUP_SURFACES = new Set<CloseSurface>(["web", "android"]);

const GROUP_MAX = 10;

export type ApprovalGroup = { key: string; part: number; botId: string; cards: CardState[] };

export function approvalAccount(card: ApprovalCard): string | null {
  if (card.about?.kind === "email") {
    const from = card.about.email.from?.trim().toLowerCase();
    return from ? `email:${from}` : null;
  }
  if (card.about) return null;
  const account = card.rows.find(([label]) => label === "Account")?.[1]?.trim();
  return account ? `account:${account}` : null;
}

export function approvalGroupKey(card: CardState): string | null {
  const c = card.card;
  if (card.status !== "open" || c.type !== "approval" || card.heldBy !== null) return null;
  if (card.waiter.kind !== "message" && card.waiter.kind !== "tool") return null;
  if (!GROUPED_ACTIONS.has(c.action) || c.answerOnCard || c.reviewInChat) return null;
  const account = approvalAccount(c);
  return account ? JSON.stringify([card.botId, c.action, account]) : null;
}

export function approvalGroups(state: AppState, botId: string): ApprovalGroup[] {
  const byKey = new Map<string, CardState[]>();
  const open = Object.values(state.cards ?? {})
    .filter((card) => card.botId === botId)
    .sort((a, b) => a.postedSeq - b.postedSeq);
  for (const card of open) {
    const key = approvalGroupKey(card);
    if (key) byKey.set(key, [...(byKey.get(key) ?? []), card]);
  }
  const groups: ApprovalGroup[] = [];
  for (const [key, cards] of byKey)
    for (let start = 0; start < cards.length; start += GROUP_MAX) {
      const part = cards.slice(start, start + GROUP_MAX);
      if (part.length > 1) groups.push({ key, part: start / GROUP_MAX, botId, cards: part });
    }
  return groups;
}

export function mayAnswerGroupFrom(via: CloseSurface | undefined): boolean {
  return GROUP_SURFACES.has(via ?? "web");
}

export function groupAnswerTargets(
  state: AppState,
  botId: string,
  key: string,
  itemIds: readonly string[],
): { cards: CardState[]; dropped: string[] } {
  const cards: CardState[] = [];
  const dropped: string[] = [];
  for (const id of new Set(itemIds)) {
    const card = state.cards?.[id];
    if (card && card.botId === botId && approvalGroupKey(card) === key) cards.push(card);
    else dropped.push(id);
  }
  return { cards, dropped };
}
