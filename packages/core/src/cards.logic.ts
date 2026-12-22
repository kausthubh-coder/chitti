import { cardAsked, needsHim } from "./chat.logic.ts";
import { hasFields } from "./dynamicCard.logic.ts";
import { phonePlugin } from "./phone.logic.ts";
import type { AppState, Card, CardClose, CardWaiter } from "./protocol.ts";

export function asksForTypedAnswer(card: Card): boolean {
  return card.type === "question" || (card.type === "dynamic" && hasFields(card));
}

export function toolFor(card: Card): Extract<CardWaiter, { kind: "tool" }>["tool"] {
  if (card.type === "blocked") return card.signIn ? "sign_in" : "need_you";
  return card.type.startsWith("login") ? "sign_in" : "approval";
}

export function askKey(card: Card, waiter: CardWaiter): string | null {
  if (waiter.kind === "phone" && waiter.actionKey && (card.type === "phone-access" || card.type === "approval"))
    return JSON.stringify([card.type, waiter.actionKey, card.origin]);
  if ((waiter.kind !== "message" && !(waiter.kind === "phone" && card.type === "approval")) || !needsHim(card))
    return null;
  if (card.type !== "approval" && card.type !== "question" && card.type !== "dynamic") return null;
  const title = cardAsked(card).trim().replace(/\s+/g, " ").toLowerCase();
  if (card.type === "approval")
    return JSON.stringify([
      card.type,
      card.action,
      card.site,
      title,
      card.rows,
      card.payment,
      card.preview,
      card.about,
      waiter.kind === "phone" ? waiter.requestId : null,
    ]);
  if (waiter.kind !== "message") return null;
  return JSON.stringify([
    card.type,
    waiter.workId,
    waiter.decisionId
      ? ["decision", waiter.decisionId]
      : [title, card.type === "question" ? card.options : card.blocks],
  ]);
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

export function cardCue(card: Card): string {
  switch (card.type) {
    case "phone-access":
    case "approval": {
      const step = card.phoneStep;
      const before = step?.forText ? " before texting" : "";
      const access = card.type === "phone-access";
      if (step?.kind === "contact" || (access && card.plugin === "contacts"))
        return access
          ? `I need Contacts access to look up a contact${before}.`
          : `I need your approval to look up a contact${before}.`;
      if (step?.kind === "conversation" || step?.kind === "texts") {
        const what = step.kind === "conversation" ? "check a conversation" : "read recent texts";
        return access ? `I need Messages access to ${what}${before}.` : `I need your approval to ${what}${before}.`;
      }
      if (access && card.reviewBeforeSend) return "I need Messages access first. You can review the text separately.";
      if (step?.kind === "send")
        return access ? "I need Messages access to send a text." : "Review the outgoing text in chat.";
      if (access) return `I need access to ${phonePlugin(card.plugin)?.name ?? "a feature"} on your phone.`;
      switch (card.action) {
        case "send":
          return card.about?.kind === "email"
            ? "Review the outgoing email in chat."
            : "Review the outgoing message in chat.";
        case "pay":
          return "Review the payment in chat.";
        case "submit":
          return "Review the submission in chat.";
        case "merge":
          return "Review the merge in chat.";
        case "post":
          return "Review the post in chat.";
        case "delete":
          return "Review what gets deleted in chat.";
      }
      return "Review the proposed action in chat.";
    }
    case "login":
    case "login-code":
    case "login-phone":
      return "I need you to sign in.";
    case "login-permission":
      return card.saved ? "I need permission to use a saved card." : "I need permission to use a saved login.";
    case "blocked":
      if (card.signIn) return "I need you to sign in.";
      return card.screen === "tab" ? "I need your help with a browser step." : "I need your help in a Mac app.";
    case "question":
      return "Choose an answer in chat.";
    case "dynamic":
      return "Check the card in chat.";
    case "webhook-secret":
      return "Open chat to finish webhook setup.";
    case "watch":
      return "";
  }
}
