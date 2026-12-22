import { ruleOffered } from "./approval.logic.ts";
import { botName, nameOf } from "./bots.logic.ts";
import { cardAsked } from "./chat.logic.ts";
import { answerLines } from "./dynamicCard.logic.ts";
import { siteOff } from "./logins.logic.ts";
import { botMayUsePhone, phonePlugin } from "./phone.logic.ts";
import type { ApprovalCard, AppState, CardState, ChatItemOf, RuleDraft } from "./protocol.ts";
import { loginAccessFor, ruleSentence, sameScope } from "./rules.logic.ts";

type CardItem = ChatItemOf<"card">;

export type Settled = { tone: "yes" | "no" | "late"; asked: string; text: string };

export function settledTitle({ card }: Pick<CardItem, "card">): string {
  if (card.type === "login-permission") return card.saved ? `A saved card on ${card.host}` : `Your ${card.site} login`;
  if (card.type === "phone-access") return `${phonePlugin(card.plugin)?.name ?? card.plugin} on your phone`;
  return cardAsked(card).trim();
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

export function settled(item: CardItem, bot: string): Settled | null {
  const { card, answer, closed } = item;
  if (!answer || closed?.status === "superseded") return null;
  const asked = settledTitle(item);
  const no = (text: string): Settled => ({ tone: "no", asked, text });
  const yes = (text: string): Settled => ({ tone: "yes", asked, text });
  if (closed?.status === "expired") return { tone: "late", asked, text: `No answer in time, so ${bot} left it` };
  if (closed?.status === "withdrawn")
    return closed.why === "legacy" ? null : no(closed.why === "stopped" ? "You stopped it" : `${bot} stopped asking`);
  if (closed?.why === "typed") return yes("You answered below");
  if (closed?.why === "elsewhere") return yes("You did it yourself");
  switch (answer.type) {
    case "option":
      return yes((card.type === "question" && card.options.find((o) => o.key === answer.key)?.label) || answer.key);
    case "values": {
      const lines = card.type === "dynamic" ? answerLines(card, answer.values).filter((line) => !line.blank) : [];
      return yes(lines.length === 1 ? lines[0]!.text : `You answered ${lines.length} questions`);
    }
    case "approve": {
      const amount = card.type === "approval" ? card.payment?.amount : undefined;
      if (closed?.by === "chitti")
        return yes(card.type === "approval" ? whyAllowed(card) : "You said yes to this for good");
      return yes(amount ? `You said yes to ${amount}` : "You said yes");
    }
    case "decline":
      return no("You said no");
    case "handled":
      if (answer.how === "approved-elsewhere") return yes("You did it");
      return answer.outcome === "stuck" ? no("You couldn't finish it") : yes("You took over");
    case "login-permission":
    case "access":
      return answer.decision === "no" ? no("You said no") : yes("You said yes");
    case "connected":
      return yes(`${answer.title} is connected`);
    case "dismissed":
      return closed ? no("You skipped it") : null;
  }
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
