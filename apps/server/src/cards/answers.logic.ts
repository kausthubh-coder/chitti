import { pickedText } from "@chitti/core/chat.logic";
import { answerLines } from "@chitti/core/dynamicCard.logic";
import type { ApprovalCard, Card, CardAnswer, ChatItem } from "@chitti/core/protocol";
import { askedGrant, scriptsCan } from "@chitti/core/screenAccess.logic";

const ALWAYS_FORMS =
  "He also set this bot's Forms and uploads to Allow. Keep calling request_approval for each form submit and file share: Chitti now approves those itself. Payments, sends, posts and deletes still wait for him.";

export function answerForModel(
  card: Card,
  answer: CardAnswer,
  itemId?: string,
  audience: "manager" | "voice" = "manager",
): string {
  if (answer.type === "option" && card.type === "question") {
    const label = card.options.find((o) => o.key === answer.key)?.label ?? answer.key;
    return `On your question "${card.prompt}", Kausthubh picked ${answer.key}: ${label}.`;
  }
  if (card.type === "dynamic" && answer.type === "values") {
    const lines = answerLines(card, answer.values).map((l) => `- ${l.label}: ${l.text}`);
    return `On your card "${card.title}", Kausthubh answered:\n${lines.join("\n")}`;
  }
  if (card.type === "dynamic" && answer.type === "dismissed")
    return `Kausthubh closed your card "${card.title}" without answering. Don't ask again unless he brings it up.`;
  if (card.type === "question" && answer.type === "dismissed")
    return `Kausthubh closed your question "${card.prompt}" without picking. Don't ask again unless he brings it up.`;
  if (card.type === "blocked" && card.signIn)
    return answer.type === "handled"
      ? "Kausthubh signed in himself. Look at the page and continue on the same tab."
      : "He closed the sign-in card. Stop here. Don't ask again unless he requests another attempt.";
  if (answer.type === "login-permission")
    return answer.decision === "no"
      ? "Kausthubh said no to using that login."
      : "Kausthubh allowed that login. Call sign_in again.";
  if (answer.type === "access")
    return answer.decision === "no"
      ? "Kausthubh said no to that on his phone. Don't try it again; tell him briefly what you'll do instead."
      : "Kausthubh allowed it. Call the phone tool again.";
  const asked = card.type === "approval" ? (audience === "voice" ? " the action on the card" : ` "${card.title}"`) : "";
  if (
    answer.type === "approve" &&
    card.type === "approval" &&
    card.screenAction?.kind === "tab" &&
    card.screenAction.file &&
    itemId
  )
    return `Kausthubh approved ${answer.always ? "this step" : "only this step"} (${card.screenAction.file.step}). Call perform_screen_approval with approval_id ${itemId} once. Check the result. ${answer.always ? ALWAYS_FORMS : "Each further action needs separate approval."}`;
  if (answer.type === "approve" && card.type === "approval" && card.scriptAccess)
    return `Kausthubh allowed it: your scripts can now ${scriptsCan(askedGrant(card.scriptAccess))}. Run the script again. If it still fails the same way, this turn started with the old limits: tell him in one line, and it works from his next message.`;
  if (answer.type === "approve")
    return card.type === "approval" && card.screenAction && itemId
      ? `Kausthubh approved${asked}. Call perform_screen_approval with approval_id ${itemId} to do the final action.${answer.always ? ` ${ALWAYS_FORMS}` : ""}`
      : `Kausthubh approved${asked}. Go ahead.`;
  if (answer.type === "decline")
    return `Kausthubh said no${asked ? ` to${asked}` : ""}. Don't do it; tell him briefly what you'll do instead.`;
  if (answer.type === "handled")
    return answer.how === "took-over"
      ? `Kausthubh took over the screen for ${Math.round(answer.heldMs / 1000)} seconds and gave it back. Look at the screen again before you continue.`
      : "Kausthubh says he handled it on his side (for example approved the Duo push). Continue.";
  return "Kausthubh dismissed this.";
}

export function answerItem(card: Card, answer: CardAnswer, botId: string, id: string, at: number): ChatItem | null {
  if (answer.type === "option" && card.type === "question")
    return { kind: "user", id, botId, at, privateToChat: true, text: pickedText(card, answer.key) };
  if (card.type !== "approval" || !LINE_AFTER.has(card.action)) return null;
  const title = answer.type === "approve" ? approvedLine(card) : answer.type === "decline" ? "You said no" : null;
  return title ? { kind: "steps", id, botId, at, steps: [{ kind: "you", title }], open: false } : null;
}

const LINE_AFTER = new Set<ApprovalCard["action"]>(["pay", "submit", "send"]);

function approvedLine(card: ApprovalCard): string {
  if (card.about?.kind === "email") return `You approved sending "${card.about.email.subject}"`;
  if (card.action === "pay") return `You approved ${card.confirm.replace(/^Pay\b\s*/i, "")}`.trim();
  return "You approved";
}
