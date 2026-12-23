import { paymentView, ruleOffered } from "./approval.logic.ts";
import { botName, nameOf } from "./bots.logic.ts";
import { factsOf } from "./cardFacts.logic.ts";
import { cardAsked } from "./chat.logic.ts";
import { answerLines } from "./dynamicCard.logic.ts";
import { siteOff } from "./logins.logic.ts";
import { botMayUsePhone, phonePlugin } from "./phone.logic.ts";
import type { ApprovalCard, AppState, Card, CardAnswer, CardState, ChatItemOf, RuleDraft } from "./protocol.ts";
import { ownWords, questionOf } from "./questions.logic.ts";
import { loginAccessFor, ruleSentence, sameScope } from "./rules.logic.ts";

type CardItem = ChatItemOf<"card">;

export type Settled = { thing: boolean; reply: string | null; late: boolean };

export function askedText({ card }: Pick<CardItem, "card">): string {
  const question = questionOf(card);
  if (question) return [question.prompt, question.body].filter((text) => text?.trim()).join("\n");
  switch (card.type) {
    case "login-permission":
      return card.saved ? `Can I use a saved card on ${card.host}?` : `Can I use your ${card.site} login?`;
    case "phone-access":
      return `Can I use ${phonePlugin(card.plugin)?.name ?? card.plugin} on your phone?`;
    default:
      return cardAsked(card).trim();
  }
}

export const isThing = (card: Card): card is ApprovalCard =>
  card.type === "approval" &&
  Boolean(card.about || card.payment || card.preview || card.file || card.written?.length || card.rows.length);

export function thingTitle(card: ApprovalCard): string {
  if (card.about?.kind === "email") return card.about.email.subject || "No subject";
  return (card.action === "pay" ? paymentView(card).title : card.title).trim().replace(/\?$/, "");
}

export function thingLine(card: ApprovalCard): string {
  const { about, payment, preview, file } = card;
  if (about?.kind === "email") return `To ${about.email.to.join(", ")}`;
  if (about?.kind === "pr") return `${about.pr.repo}, pull request ${about.pr.number}`;
  return (
    payment?.amount ||
    factsOf(card.rows)
      .map(({ value }) => value)
      .join(" · ") ||
    file?.name ||
    preview ||
    ""
  );
}

const APPROVED: Partial<Record<ApprovalCard["action"], string>> = {
  submit: "Submit it",
  send: "Send it",
  post: "Post it",
  delete: "Delete it",
  merge: "Merge it",
};
const DECLINED: Partial<Record<ApprovalCard["action"], string>> = {
  pay: "Don't pay",
  submit: "Not yet",
  send: "Don't send it",
  post: "Don't post it",
  delete: "Don't delete it",
  merge: "Not yet",
};

function replyTo(card: Card, answer: CardAnswer): string {
  switch (answer.type) {
    case "option":
      return (card.type === "question" && card.options.find((o) => o.key === answer.key)?.label.trim()) || answer.key;
    case "values": {
      const words = ownWords(card, answer);
      if (words) return words;
      const lines =
        card.type === "dynamic"
          ? answerLines(card, answer.values).filter((line) => !line.blank && line.text.trim())
          : [];
      if (!lines.length) return "Done";
      return lines.length === 1 ? lines[0]!.text : lines.map(({ label, text }) => `${label}: ${text}`).join("\n");
    }
    case "approve":
      if (card.type !== "approval") return "Yes";
      if (card.wholeShot) return card.confirm;
      return card.payment ? `Pay ${card.payment.amount}` : (APPROVED[card.action] ?? "Yes");
    case "decline":
      if (card.type !== "approval") return "No";
      return card.wholeShot ? card.decline : (DECLINED[card.action] ?? "No");
    case "handled":
      if (card.type === "blocked" && card.box && answer.how === "approved-elsewhere") return "Entered it";
      if (answer.how === "approved-elsewhere") return "I did it";
      return answer.outcome === "stuck" ? "I couldn't finish it" : "Done";
    case "login-permission":
    case "access":
      return answer.decision === "no" ? "Not now" : "Yes";
    case "connected":
      return "Connected";
    case "dismissed":
      return "Not now";
  }
}

const DONE: Partial<Record<ApprovalCard["action"], [string, string]>> = {
  send: ["Sent", "send"],
  post: ["Posted", "post"],
  submit: ["Submitted", "submit"],
};

export function whyAllowed({ allowedBy, action, site }: ApprovalCard): string {
  if (!allowedBy) return "You said yes to this for good";
  if ("text" in allowedBy) return allowedBy.text;
  if (site) return "Went ahead because you asked";
  const [done, tried] = DONE[action] ?? ["Done", "do"];
  return allowedBy.failed
    ? `Tried to ${tried} this because you asked. It may not have gone through`
    : `${done} because you asked`;
}

export function settled({ card, answer, closed }: Pick<CardItem, "card" | "answer" | "closed">): Settled | null {
  if (!answer || closed?.status === "superseded" || closed?.status === "withdrawn") return null;
  const thing = isThing(card);
  if (closed?.status === "expired") return { thing, reply: null, late: true };
  if (closed?.by === "chitti" && answer.type === "approve") {
    const asked = card.type === "approval" && card.allowedBy && "said" in card.allowedBy;
    return thing && asked ? { thing, reply: null, late: false } : null;
  }
  if (closed?.why === "typed") return { thing, reply: null, late: false };
  if (closed?.why === "elsewhere") return { thing, reply: "I did it", late: false };
  if (answer.type === "dismissed" && (!closed || closed.why === "legacy")) return null;
  return { thing, reply: replyTo(card, answer), late: false };
}

export function replyToAll(items: readonly CardItem[]): string {
  const reply = settled(items[0]!)?.reply ?? "";
  if (items.length === 1) return reply;
  return items[0]!.answer?.type === "decline" ? "Not these" : `Yes, all ${items.length}`;
}

export type AlwaysOffer = { label: string } & (
  | { kind: "rule"; rule: RuleDraft }
  | { kind: "login"; login: string }
  | { kind: "phone"; plugin: string }
);

export function alwaysOffer(state: AppState, item: CardState | undefined): AlwaysOffer | null {
  const s = item && state.bots[item.botId];
  if (!s || item.status !== "answered" || item.close?.why !== "answer" || item.close.by !== "you") return null;
  const { card } = item;
  const { answer } = item.close;
  const name = botName(s.bot);
  if (card.type === "approval" && answer?.type === "approve" && !answer.always) {
    const rule = ruleOffered(card, item.botId);
    if (!rule || Object.values(state.rules).some((saved) => sameScope(saved, rule))) return null;
    return { kind: "rule", rule, label: `Always allow: ${ruleSentence(rule, (id) => nameOf(state, id))}` };
  }
  if (card.type === "login-permission" && answer?.type === "login-permission" && answer.decision === "once") {
    if (item.fromThread || card.saved || !card.itemId) return null;
    if (siteOff(state, card.site) || loginAccessFor(state, item.botId, card.itemId) !== "ask") return null;
    return { kind: "login", login: card.itemId, label: `Always allow ${name} to use it` };
  }
  if (card.type === "phone-access" && answer?.type === "access" && answer.decision === "once") {
    if (botMayUsePhone(s.bot.apps, card.plugin)) return null;
    const plugin = phonePlugin(card.plugin)?.name ?? card.plugin;
    return { kind: "phone", plugin: card.plugin, label: `Always allow ${name} to use ${plugin}` };
  }
  return null;
}
