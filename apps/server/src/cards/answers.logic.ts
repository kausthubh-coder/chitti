import { andList, cardAsked, pickedText } from "@chitti/core/chat.logic";
import { answerLines } from "@chitti/core/dynamicCard.logic";
import { emailWords } from "@chitti/core/emailEdit.logic";
import type { ApprovalCard, Card, CardAnswer, ChatItem } from "@chitti/core/protocol";
import { ownWords, questionOf } from "@chitti/core/questions.logic";
import { askedGrant, scriptsCan } from "@chitti/core/screenAccess.logic";
import { sensitiveText } from "../memory/safeText.logic.ts";

const frees = (waiting: readonly string[]) =>
  waiting.length
    ? ` That frees ${andList(waiting)}: finish ${waiting.length === 1 ? "it" : "them"} now, unless another answer is still missing. If this holds on another day too, save it so you never ask again.`
    : "";

const leftOpen = (waiting: readonly string[]) =>
  waiting.length
    ? ` Say in one line that ${andList(waiting)} ${waiting.length === 1 ? "stays" : "stay"} open for now, and go on with everything else.`
    : "";

export function answerForModel(card: Card, answer: CardAnswer, waiting: readonly string[] = []): string {
  if (answer.type === "option" && card.type === "question") {
    const label = card.options.find((o) => o.key === answer.key)?.label ?? answer.key;
    return `On your question "${card.prompt}", Kausthubh picked ${answer.key}: ${label}.${frees(waiting)}`;
  }
  const words = ownWords(card, answer);
  if (words) return `On your question "${cardAsked(card)}", Kausthubh answered: ${words}${frees(waiting)}`;
  if (card.type === "dynamic" && answer.type === "values") {
    const lines = answerLines(card, answer.values).map((l) => `- ${l.label}: ${l.text}`);
    return `On your card "${card.title}", Kausthubh answered:\n${lines.join("\n")}`;
  }
  if (questionOf(card) && answer.type === "dismissed")
    return `Kausthubh closed your question "${cardAsked(card)}" without ${card.type === "question" ? "picking" : "answering"}.${leftOpen(waiting)} Don't ask again unless he brings it up.`;
  if (card.type === "dynamic" && answer.type === "dismissed")
    return `Kausthubh closed your card "${card.title}" without answering. Don't ask again unless he brings it up.`;
  if (card.type === "connect")
    return answer.type === "connected"
      ? `Kausthubh connected ${answer.title}. You can use it now: call account_tools with app="${answer.item}". Carry on with what he asked and don't ask him to repeat it.`
      : `Kausthubh closed the card to add ${card.target.name}. Do what you can without it. Don't ask again unless he brings it up.`;
  if (card.type === "blocked" && answer.type === "dismissed")
    return "Kausthubh closed the card without doing the step. Stop this step, say in one line what stays open, and go on with everything else. Don't ask again for 12 hours unless he brings it up.";
  if (card.type === "login-permission" && card.saved && answer.type === "login-permission")
    return answer.decision === "no"
      ? "Kausthubh said no to using a saved card."
      : "Kausthubh picked a card. Call fill_card again.";
  if (answer.type === "login-permission")
    return answer.decision === "no"
      ? "Kausthubh said no to using that login."
      : "Kausthubh allowed that login. Call sign_in again.";
  if (answer.type === "access")
    return answer.decision === "no"
      ? "Kausthubh said no to that on his phone. Don't try it again; tell him briefly what you'll do instead."
      : "Kausthubh allowed it. Call the phone tool again.";
  const asked = card.type === "approval" ? ` "${card.title}"` : "";
  if (answer.type === "approve" && card.type === "approval" && card.scriptAccess)
    return `Kausthubh allowed it: your scripts can now ${scriptsCan(askedGrant(card.scriptAccess))}. Run the script again. If it still fails the same way, this turn started with the old limits: tell him in one line, and it works from his next message.`;
  if (answer.type === "approve" && card.type === "approval" && answer.written?.length)
    return `Kausthubh allowed${asked} once, with his own wording. First put exactly this in the form:\n${(card.written ?? []).map(({ question }, at) => `- ${question}: ${answer.written![at]}`).join("\n")}\nThen do it now yourself, without asking again, and check the result on screen.`;
  if (answer.type === "approve" && answer.email)
    return `Kausthubh allowed${asked} once, after changing the email. Make the open email exactly this first:\n${emailWords(answer.email)}\n\nThen send it now yourself, without asking again, and check the result on screen. Use his wording from now on.`;
  if (answer.type === "approve" && card.type === "approval" && card.site)
    return `Kausthubh allowed${asked}${answer.always ? " and saved a rule, so he won't be asked for this again" : " once"}. Do it now yourself, then check the result on screen.`;
  if (answer.type === "approve") return `Kausthubh approved${asked}. Go ahead.`;
  if (answer.type === "decline")
    return `Kausthubh said no${asked ? ` to${asked}` : ""}. Don't do it; tell him briefly what you'll do instead.`;
  if (answer.type === "handled") {
    const was = waiting.length
      ? ` This was for ${andList(waiting)}: finish ${waiting.length === 1 ? "it" : "them"} now.`
      : "";
    if (answer.how === "approved-elsewhere")
      return "Kausthubh says he handled it on his side (for example approved the Duo push). Continue." + was;
    const seconds = Math.round(answer.heldMs / 1000);
    if (answer.outcome === "stuck")
      return `Kausthubh took over for ${seconds} seconds and couldn't finish the step. Look at the screen, then try another way or tell him what's still in the way. Don't ask for the same thing again.`;
    return `Kausthubh took over for ${seconds} seconds${answer.outcome === "finished" ? " and finished the step" : ""}. Look at the screen, don't repeat what he did, and continue the task. ${asked ? `He did not approve${asked}.` : "This isn't an approval to pay, send or submit."}${was}`;
  }
  return "Kausthubh dismissed this.";
}

export function hisEmail(answer: CardAnswer | undefined): string {
  if (answer?.type !== "approve" || !answer.email) return "";
  const words = emailWords(answer.email);
  return sensitiveText(words)
    ? " He changed the email first. His version isn't shown to you because it looks private. "
    : ` He changed the email first. This is his version, so use it and not your old wording:\n${words}\n\n`;
}

export function answerItem(card: Card, answer: CardAnswer, botId: string, id: string, at: number): ChatItem | null {
  if (answer.type === "option" && card.type === "question")
    return { kind: "user", id, botId, at, privateToChat: true, notHisWords: true, text: pickedText(card, answer.key) };
  if (card.type !== "approval" || !LINE_AFTER.has(card.action)) return null;
  const title = answer.type === "approve" ? approvedLine(card) : answer.type === "decline" ? "You said no" : null;
  return title ? { kind: "steps", id, botId, at, steps: [{ kind: "you", title }], open: false } : null;
}

const LINE_AFTER = new Set<ApprovalCard["action"]>(["pay", "submit", "send", "post", "delete"]);

function approvedLine(card: ApprovalCard): string {
  if (card.about?.kind === "email") return `You approved sending "${card.about.email.subject}"`;
  if (card.site) return `You approved "${card.title}"`;
  if (card.action === "pay") return `You approved ${card.confirm.replace(/^Pay\b\s*/i, "")}`.trim();
  return "You approved";
}
