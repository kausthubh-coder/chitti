import { nameOf } from "@chitti/core/bots.logic";
import type { ApprovalCard, Rule, RuleSays } from "@chitti/core/protocol";
import { type Act, decide, ruleSentence } from "@chitti/core/rules.logic";
import { postDecided } from "../cards/ledger.ts";
import type { EventLog } from "../events/eventLog.ts";
import type { Judge } from "./judge.ts";

export type Ruling = { says: RuleSays; rule?: Rule; again: () => RuleSays };

export type Permissions = ReturnType<typeof createPermissions>;

export function createPermissions(log: EventLog, judge: Judge, newId: () => string) {
  const sentence = (rule: Rule) => ruleSentence(rule, (id) => nameOf(log.state(), id));
  return {
    sentence,
    now: (act: Act) => decide(log.state().rules, act),
    async check(act: Act, content: unknown, signal: AbortSignal, approved = false): Promise<Ruling> {
      const asked = approved ? [] : decide(log.state().rules, act).judge;
      const words = new Map(asked.map((rule) => [rule.id, rule.when]));
      const answers = asked.length ? await judge(asked, content, signal) : {};
      const rulingNow = () => {
        const { rules } = log.state();
        const judged = Object.fromEntries(
          Object.entries(answers).filter(([id]) => rules[id] && rules[id].when === words.get(id)),
        );
        return decide(rules, act, judged);
      };
      const { says, rule } = rulingNow();
      return { says, ...(rule ? { rule } : {}), again: () => rulingNow().says };
    },
    letThrough(botId: string, card: ApprovalCard, rule: Rule, id = newId()) {
      postDecided(
        log,
        botId,
        id,
        card,
        { kind: "none" },
        { status: "answered", why: "answer", by: "chitti", via: "chitti", answer: { type: "approve" } },
        { kind: "note", id: newId(), botId, at: Date.now(), text: sentence(rule), rule: { id: rule.id } },
      );
      log.append({ type: "rule.used", ruleId: rule.id });
    },
    refusal: (rule: Rule | undefined, what: string) =>
      rule
        ? `Kausthubh has a rule: "${sentence(rule)}". Don't do it. Tell him what you wanted to do instead.`
        : `Kausthubh doesn't let bots ${what}. Don't do it. Tell him what you wanted to do instead.`,
  };
}
