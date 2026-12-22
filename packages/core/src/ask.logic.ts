import { approvalOrigin, approvalScreen, paymentView, siteLabel } from "./approval.logic.ts";
import { detailRows, type Fact } from "./cardFacts.logic.ts";
import { needsFingerprint } from "./chat.logic.ts";
import type { ApprovalCard, AppState, Card, CardAnswer } from "./protocol.ts";
import { cardLine } from "./state.logic.ts";
import { screenHolder } from "./today.logic.ts";

export type AskAnswer = { key: string; label: string; yes: boolean; answer: CardAnswer; fingerprint: boolean };
export type Ask = { title: string; facts: string; detail: string; answers: AskAnswer[] };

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

const rowText = ({ label, value }: Pick<Fact, "label" | "value">) =>
  PLAIN_ROWS.has(label) ? value : `${label} ${value}`;
const lines = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join("\n");

function paymentText(card: ApprovalCard, state: AppState): Pick<Ask, "facts" | "detail"> {
  const paysWith = card.payment?.card ?? card.rows.find(([name]) => name === "Card")?.[1] ?? "";
  const shortCard = paysWith.replace(/ ending (?:in )?(?=\d{4}$)/, " ");
  return {
    facts: lines(
      paymentView(card).warning,
      [card.payment?.amount, shortCard].filter(Boolean).join(" · "),
      card.site && siteLabel(card.site),
      approvalOrigin(card.origin, state),
    ),
    detail: [
      ...detailRows(card)
        .filter(({ value }) => value !== paysWith)
        .map(rowText),
      card.goal,
      card.preview,
    ]
      .filter(Boolean)
      .join(" · "),
  };
}

function approvalFacts(card: ApprovalCard, state: AppState): string {
  const email = card.about?.kind === "email" ? card.about.email : null;
  const facts = detailRows(card);
  const short = [
    card.site ? siteLabel(card.site) : "",
    email ? `To ${email.to.join(", ")}` : "",
    email?.cc.length ? `Cc ${email.cc.join(", ")}` : "",
    email?.bcc?.length ? `Bcc ${email.bcc.join(", ")}` : "",
    email?.subject ?? "",
    ...facts.filter(({ long }) => !long).map(rowText),
  ];
  return lines(
    card.goal,
    short.filter(Boolean).join(" · "),
    approvalOrigin(card.origin, state),
    ...facts.filter(({ long }) => long).map(({ label, value }) => `${label}: ${value}`),
    email?.body,
    card.preview,
  );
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
      detail: card.body ?? "",
      answers: card.options.map(({ key, label }) => ({
        key,
        label,
        yes: false,
        answer: { type: "option", key },
        fingerprint: false,
      })),
    };
  if (card.type !== "approval") return { title, facts: "", detail: "", answers: [] };
  return {
    title: card.action === "pay" ? paymentView(card).title : title,
    ...(card.action === "pay" ? paymentText(card, state) : { facts: approvalFacts(card, state), detail: "" }),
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
