import { nameOf } from "@chitti/core/bots.logic";
import type { ApprovalCard, CardState, Rule, RuleSays } from "@chitti/core/protocol";
import { type Act, decide, ruleSentence } from "@chitti/core/rules.logic";
import { postDecided } from "../cards/ledger.ts";
import type { EventLog } from "../events/eventLog.ts";
import { toolRun } from "../tools/runContext.ts";
import { createHisRequests, type HisRequest, isEditing, requestSpent } from "./hisRequest.ts";
import { judgeConditions } from "./judge.ts";
import type { AskQuick } from "./quick.ts";

const SAME_SUBMISSION = "You allowed this one before. The page wanted it sent again for a new code.";

export type Ruling = { says: RuleSays; rule?: Rule; request?: HisRequest; again: () => RuleSays };

export type Permissions = ReturnType<typeof createPermissions>;

export function createPermissions(log: EventLog, ask: AskQuick, newId: () => string) {
  const requests = createHisRequests(log, ask);
  const sentence = (rule: Rule) => ruleSentence(rule, (id) => nameOf(log.state(), id));
  return {
    sentence,
    sawResult: requests.sawResult,
    now: (act: Act) => decide(log.state().rules, act),
    async check(
      act: Act,
      card: ApprovalCard,
      content: unknown,
      signal: AbortSignal,
      approved = false,
    ): Promise<Ruling> {
      const from = log.state().seq;
      const heWrote = () => !approved && !toolRun.getStore()?.worker && log.writtenSince(act.botId, from);
      const asked = approved ? [] : decide(log.state().rules, act).judge;
      const words = new Map(asked.map((rule) => [rule.id, rule.when]));
      const answers = asked.length ? await judgeConditions(ask, asked, content, signal) : {};
      const byRules = () => {
        const { rules } = log.state();
        const judged = Object.fromEntries(
          Object.entries(answers).filter(([id]) => rules[id] && rules[id].when === words.get(id)),
        );
        return decide(rules, act, judged);
      };
      const { says, rule, hisRequestCounts } = byRules();
      const request =
        hisRequestCounts && !approved ? await requests.find(act, card, content, signal).catch(() => null) : null;
      if (!request)
        return {
          says,
          ...(rule ? { rule } : {}),
          again: () => {
            const now = byRules().says;
            return now === "does" && heWrote() ? "asks" : now;
          },
        };
      const again = () => {
        const current = byRules();
        return current.hisRequestCounts && !log.writtenSince(act.botId, request.upTo) ? "does" : current.says;
      };
      return again() === "does" ? { says: "does", request, again } : { says: "asks", again: () => byRules().says };
    },
    letThrough(botId: string, card: ApprovalCard, { rule, request }: Ruling, id = newId()): string | null {
      const allowedBy = request
        ? { message: request.message, said: request.said }
        : rule && { rule: rule.id, text: sentence(rule) };
      if (!allowedBy) return id;
      const posted = postDecided(
        log,
        botId,
        id,
        { ...card, allowedBy },
        { kind: "none" },
        { status: "answered", why: "answer", by: "chitti", via: "chitti", answer: { type: "approve" } },
        (state) => !request || !(requestSpent(state, botId, request, card) || isEditing(state, botId, card)),
      );
      if (!posted.ok) return null;
      if (rule) log.append({ type: "rule.used", ruleId: rule.id });
      return id;
    },
    letThroughAgain(botId: string, card: ApprovalCard, yes: CardState, id: string, stillTrue: () => boolean) {
      const allowedBy = { rule: yes.id, text: SAME_SUBMISSION };
      return postDecided(
        log,
        botId,
        id,
        { ...card, allowedBy },
        { kind: "none" },
        { status: "answered", why: "answer", by: "chitti", via: "chitti", answer: { type: "approve" } },
        stillTrue,
      ).ok;
    },
    didNotFinish(botId: string, { request }: Ruling, itemId: string) {
      if (request) log.append({ type: "card.failed", botId, itemId });
    },
    refusal: (rule: Rule | undefined, what: string) =>
      rule
        ? `Kausthubh has a rule: "${sentence(rule)}". Don't do it. Tell him what you wanted to do instead.`
        : `Kausthubh doesn't let bots ${what}. Don't do it. Tell him what you wanted to do instead.`,
  };
}
