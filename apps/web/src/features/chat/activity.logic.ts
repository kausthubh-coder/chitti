import { cardAsked, needsHim } from "@chitti/core/chat.logic";
import { botMayUsePhone } from "@chitti/core/phone.logic";
import type { AppState, CardState, ChatItemOf } from "@chitti/core/protocol";
import { loginRuleFor } from "@chitti/core/rules.logic";

export function helperName(name: string) {
  return name.replace(/^./, (c) => c.toUpperCase()).replace(/-(\d+)$/, " $1");
}
export function requestType(card: CardState["card"]) {
  switch (card.type) {
    case "question":
      return "Question";
    case "approval":
      return "Approval";
    case "blocked":
      return "Take over";
    case "dynamic":
      return "Form";
    case "phone-access":
      return "Phone access";
    case "login-permission":
      return "Saved login";
    case "login-code":
      return "Sign-in code";
    case "login-phone":
      return "Phone sign-in";
    case "login":
      return "Sign in";
    default:
      return "Update";
  }
}
export function decisionLabel(item: CardState, state: AppState) {
  if (item.status === "expired") return "Expired";
  if (item.status === "superseded") return "Replaced";
  if (item.status === "withdrawn") return item.close?.why === "stopped" ? "Stopped" : "Withdrawn";
  const close = item.close;
  if (!close) return item.heldBy ? "In your hands" : "Waiting for you";
  if (close.why === "elsewhere") return "Answered elsewhere";
  if (close.why === "typed") return "Answered in chat";
  const a = close.answer;
  switch (a?.type) {
    case "decline":
      return "Declined";
    case "approve":
      return close.by === "chitti"
        ? "Allowed by your Forms setting"
        : a.always
          ? "Approved · always allowed from now on"
          : "Approved";
    case "dismissed":
      return "Dismissed";
    case "handled":
      return a.how === "took-over" ? "You took over" : "Handled elsewhere";
    case "login-permission":
    case "access": {
      const current = item.card;
      const saved =
        current.type === "login-permission"
          ? !!current.itemId && loginRuleFor(state, item.botId, current.itemId) === "allow"
          : current.type === "phone-access" && botMayUsePhone(state.bots[item.botId]?.bot.apps ?? [], current.plugin);
      return a.decision === "no"
        ? "Declined"
        : a.decision === "always"
          ? saved
            ? "Always · permission saved"
            : "Always selected · no saved grant"
          : a.type === "access"
            ? "10 minutes selected"
            : "Once selected";
    }
    case "secret":
      return a.result === "saved" ? "Saved privately" : "Entered privately";
    default:
      return "Answered";
  }
}
export function activityFor(cards: AppState["cards"], botId: string) {
  const mine = Object.values(cards).filter((c) => c.botId === botId && needsHim(c.card));
  const open = mine.filter((c) => c.status === "open").sort((a, b) => b.postedSeq - a.postedSeq);
  const history = mine
    .filter((c) => c.status !== "open")
    .sort((a, b) => (b.closedSeq ?? 0) - (a.closedSeq ?? 0))
    .slice(0, 12);
  return { open, history };
}
export function requestTitle(c: CardState) {
  const title = cardAsked(c.card).trim();
  return title.length > 135 ? `${title.slice(0, 134)}…` : title;
}
export function restoreRequest(c: CardState): ChatItemOf<"card"> {
  return { kind: "card", id: c.id, botId: c.botId, at: c.postedAt ?? 0, answer: null, waiter: c.waiter, card: c.card };
}
