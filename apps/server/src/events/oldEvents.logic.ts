import type { EventBody, RuleDraft, RuleKind, RuleSays } from "@chitti/core/protocol";
import { appRuleCommand } from "@chitti/core/rules.logic";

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

type OldRules =
  | {
      type: "grant.added";
      botId: string;
      grant: { id: string; site: string; action: Exclude<RuleKind, "read" | "edit">; grantedAt: number };
    }
  | { type: "grant.removed"; grantId: string }
  | {
      type: "rule.set";
      app: string;
      group: "read" | "write" | "send" | "delete";
      action: "allow" | "ask" | "never";
      botId?: string;
    };

const SAYS: Record<"allow" | "ask" | "never", RuleSays> = { allow: "does", ask: "asks", never: "never" };

function ruleNow(event: OldRules, at: number): EventBody {
  if (event.type === "grant.removed") return { type: "rule.removed", ruleId: event.grantId };
  if (event.type === "grant.added") {
    const { id, site, action, grantedAt } = event.grant;
    const draft: RuleDraft = { says: "does", botId: event.botId, kinds: [action], where: { type: "site", site } };
    return { type: "rule.saved", rule: { ...draft, id, savedAt: grantedAt } };
  }
  const { app, group, action, botId } = event;
  if (botId && app.startsWith("login:"))
    return { type: "login.access", botId, login: app.slice("login:".length), access: action };
  if (!botId && app.startsWith("site:"))
    return { type: "site.signIn", site: app.slice("site:".length), on: action !== "never" };
  const kind = group === "write" ? "edit" : group;
  const id = `${botId ? `${botId}:` : ""}${app}:${kind}`;
  const hadNoEffect =
    botId || (kind === "send" && !app.startsWith("phone.") && !(app === "plugin.t3" && action === "never"));
  const command = hadNoEffect ? null : appRuleCommand({}, app, kind, SAYS[action]);
  return command?.type === "rule.save"
    ? {
        type: "rule.saved",
        rule: {
          ...command.draft,
          ...(kind === "delete" && action === "allow" && !app.startsWith("phone.")
            ? { inRoutines: true as const }
            : {}),
          id,
          savedAt: at,
        },
      }
    : { type: "rule.removed", ruleId: id };
}

export function currentEvent(stored: EventBody, at: number): EventBody {
  const { type } = stored as { type: string };
  if (type === "grant.added" || type === "grant.removed" || type === "rule.set")
    return ruleNow(stored as unknown as OldRules, at);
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
