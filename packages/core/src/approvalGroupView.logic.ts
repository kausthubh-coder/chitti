import type { CardState } from "./protocol.ts";

export function groupTitle(cards: readonly Pick<CardState, "card">[], botName: string): string {
  const first = cards[0]?.card;
  const n = cards.length;
  if (first?.type === "approval" && first.about?.kind === "email") return `${botName} wants to send ${n} emails`;
  if (first?.type === "approval" && first.action === "send") return `${botName} wants to send ${n} things`;
  return `${botName} wants your OK for ${n} things`;
}
