import { needsHim } from "./chat.logic.ts";
import type { AppState, Card, ChatItemOf } from "./protocol.ts";

export function cardHasAlert(card: Card) {
  return needsHim(card) || card.type === "webhook-secret";
}

export function attentionOf(state: AppState) {
  return Object.values(state.cards ?? {})
    .filter((card) => card.status === "open" && state.bots[card.botId] && cardHasAlert(card.card))
    .sort((a, b) => b.postedSeq - a.postedSeq)
    .map(({ id, botId, card, postedSeq, postedAt }) => ({
      key: `card:${id}`,
      botId,
      seq: postedSeq,
      card: {
        kind: "card",
        id,
        botId,
        card,
        at: postedAt ?? state.bots[botId]!.items.find((item) => item.id === id)?.at ?? 0,
        answer: null,
      } satisfies ChatItemOf<"card">,
    }));
}
