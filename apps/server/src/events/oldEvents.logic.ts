import type { EventBody } from "@chitti/core/protocol";

type OldCard = {
  type: string;
  host?: string;
  site?: string;
  reason?: string;
  signIn?: true;
};
type OldAnswer = { type: string };
type OldWaiter = { kind: string; tool?: string };
type OldBot = { primary?: boolean; voiceSettings?: { persona?: string } };
type OldEvent = {
  type: string;
  bot?: OldBot;
  patch?: OldBot;
  item?: { kind: string; card: OldCard; answer: OldAnswer | null; waiter?: OldWaiter };
  answer?: OldAnswer;
  close?: { answer?: OldAnswer };
};

const SIGN_IN_CARDS = ["login", "login-code", "login-phone"];

const answerNow = <T extends OldAnswer | null | undefined>(answer: T) =>
  answer?.type === "secret" ? { type: "handled", how: "approved-elsewhere", heldMs: 0 } : answer;

function cardNow({ signIn: _, ...card }: OldCard) {
  if (!SIGN_IN_CARDS.includes(card.type)) return card;
  return {
    type: "blocked",
    reason: `Sign in to ${card.site}.`,
    ...(card.reason ? { goal: card.reason } : {}),
    screen: "tab",
    target: card.host,
  };
}

function botNow({ primary: _, voiceSettings, ...bot }: OldBot) {
  if (!voiceSettings) return bot;
  const { persona: _persona, ...voice } = voiceSettings;
  return { ...bot, voiceSettings: voice };
}

export function currentEvent(stored: EventBody): EventBody {
  const event = stored as OldEvent;
  if (event.type === "bot.created" && event.bot) return { ...event, bot: botNow(event.bot) } as EventBody;
  if (event.type === "bot.updated" && event.patch) return { ...event, patch: botNow(event.patch) } as EventBody;
  if (event.type === "card.answered") return { ...event, answer: answerNow(event.answer) } as EventBody;
  if (event.type === "card.closed" && event.close?.answer)
    return { ...event, close: { ...event.close, answer: answerNow(event.close.answer) } } as EventBody;
  if (event.type !== "item.added" || event.item?.kind !== "card") return stored;
  const { item } = event;
  const card = cardNow(item.card);
  const waiter =
    item.waiter?.kind === "tool" && card.type === "blocked" ? { ...item.waiter, tool: "need_you" } : item.waiter;
  return {
    ...event,
    item: { ...item, card, answer: answerNow(item.answer), ...(waiter ? { waiter } : {}) },
  } as EventBody;
}
