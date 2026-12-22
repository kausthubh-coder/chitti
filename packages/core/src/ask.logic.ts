import { approvalOrigin, approvalScreen, paymentView, siteLabel } from "./approval.logic.ts";
import { needsFingerprint } from "./chat.logic.ts";
import type { ApprovalCard, AppState, Card, CardAnswer } from "./protocol.ts";
import { cardLine } from "./state.logic.ts";
import { screenHolder } from "./today.logic.ts";

export type AskAnswer = { key: string; label: string; yes: boolean; answer: CardAnswer; fingerprint: boolean };
export type Ask = { title: string; facts: string; answers: AskAnswer[] };

const PLAIN_ROWS = new Set(["Card", "Change", "Checks", "Site", "When", "Where"]);

export function declineLabel(card: ApprovalCard): string {
  if (card.action === "pay") return "Don't pay";
  if (card.action === "send") return "Don't send";
  return card.decline;
}

export function acceptLabel(card: ApprovalCard): string {
  if (card.payment?.pageTotal) return "Check again";
  return card.payment ? `Pay ${card.payment.amount}` : card.confirm;
}

function approvalFacts(card: ApprovalCard, state: AppState): string {
  const email = card.about?.kind === "email" ? card.about.email : null;
  const short = [
    card.payment?.amount ?? "",
    card.payment?.card ?? "",
    card.site ? siteLabel(card.site) : "",
    email ? `To ${email.to.join(", ")}` : "",
    email?.cc.length ? `Cc ${email.cc.join(", ")}` : "",
    email?.bcc?.length ? `Bcc ${email.bcc.join(", ")}` : "",
    email?.subject ?? "",
    ...card.rows.map(([name, value]) => (PLAIN_ROWS.has(name) ? value : `${name} ${value}`)),
  ];
  return [
    (card.action === "pay" && paymentView(card).warning) || "",
    short.filter(Boolean).join(" · "),
    approvalOrigin(card.origin, state) ?? "",
    card.goal ?? "",
    email?.body ?? "",
    card.preview ?? "",
  ]
    .filter(Boolean)
    .join("\n");
}

function onlyInChat(card: ApprovalCard, botId: string, state: AppState, now: number): boolean {
  const screen = approvalScreen(card);
  return Boolean(
    card.answerOnCard ||
      card.reviewInChat ||
      card.file ||
      card.about?.kind === "pr" ||
      card.payment?.pageTotal ||
      (card.execution && card.execution.expiresAt <= now) ||
      (screen && screenHolder(state, botId, screen)?.kind === "you"),
  );
}

export const askTitle = (card: Card) => (card.type === "blocked" ? card.reason : cardLine(card));

export function askOf(card: Card, botId: string, state: AppState, now: number): Ask {
  const title = askTitle(card);
  if (card.type === "question")
    return {
      title,
      facts: "",
      answers: card.options.map(({ key, label }) => ({
        key,
        label,
        yes: false,
        answer: { type: "option", key },
        fingerprint: false,
      })),
    };
  if (card.type !== "approval") return { title, facts: "", answers: [] };
  return {
    title: card.action === "pay" ? paymentView(card).title : title,
    facts: approvalFacts(card, state),
    answers: onlyInChat(card, botId, state, now)
      ? []
      : [
          { key: "no", label: declineLabel(card), yes: false, answer: { type: "decline" }, fingerprint: false },
          {
            key: "yes",
            label: acceptLabel(card),
            yes: true,
            answer: { type: "approve" },
            fingerprint: needsFingerprint(card),
          },
        ],
  };
}
