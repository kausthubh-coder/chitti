import { cardAsked, needsHim } from "./chat.logic.ts";
import { hasFields } from "./dynamicCard.logic.ts";
import type { AppState, Card, CardClose, CardWaiter } from "./protocol.ts";

export function asksForTypedAnswer(card: Card): boolean {
  return card.type === "question" || (card.type === "dynamic" && hasFields(card));
}

export function toolFor(card: Card): Extract<CardWaiter, { kind: "tool" }>["tool"] {
  if (card.type === "blocked") return "need_you";
  return card.type.startsWith("login") ? "sign_in" : "approval";
}

export function askKey(card: Card, waiter: CardWaiter): string | null {
  if ((waiter.kind !== "message" && !(waiter.kind === "phone" && card.type === "approval")) || !needsHim(card))
    return null;
  if (card.type !== "approval" && card.type !== "question" && card.type !== "dynamic") return null;
  const title = cardAsked(card).trim().replace(/\s+/g, " ").toLowerCase();
  if (card.type === "approval")
    return JSON.stringify([
      card.type,
      card.action,
      title,
      card.rows,
      card.preview,
      card.about,
      waiter.kind === "phone" ? (waiter.actionKey ?? waiter.requestId) : null,
    ]);
  return `${card.type}:${title}`;
}

export function supersededBy(state: AppState, botId: string, card: Card, waiter: CardWaiter): string[] {
  const key = askKey(card, waiter);
  if (!key) return [];
  return Object.values(state.cards)
    .filter((older) => older.botId === botId && older.status === "open" && askKey(older.card, older.waiter) === key)
    .map((older) => older.id);
}

export function displayedAnswer(close: CardClose) {
  return close.answer ?? { type: "dismissed" as const };
}
