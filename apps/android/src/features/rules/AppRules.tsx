import { newRuleFor, rulesForApp, withoutRules } from "@chitti/core/ruleEdit.logic";
import { saysFor } from "@chitti/core/rules.logic";
import { watchesStoppedBy } from "@chitti/core/signals.logic";
import { Plus } from "lucide-react-native";
import { useState } from "react";
import { useChitti } from "../../lib/store";
import { ActRow, Group, Problem } from "../../ui/rows";
import { RuleRows } from "./RuleRows";
import { RuleSheet } from "./RuleSheet";

export function AppRules({ app, account, botId }: { app: string; account?: string; botId?: string }) {
  const { state } = useChitti();
  const [adding, setAdding] = useState(false);
  const rules = rulesForApp(state, app, account).filter((rule) => !botId || !rule.botId || rule.botId === botId);
  const stopped = saysFor(state, app, "read") === "does" ? 0 : watchesStoppedBy(state, app);
  return (
    <>
      <Group label="Rules" help={`With no rule. ${withoutRules(app)}`}>
        <RuleRows rules={rules} />
        <ActRow icon={Plus} title="Add a rule" onAct={() => setAdding(true)} />
      </Group>
      <Problem>
        {stopped
          ? `${stopped === 1 ? "One routine has" : `${stopped} routines have`} stopped, because a rule keeps bots from reading this on their own.`
          : null}
      </Problem>
      {adding ? (
        <RuleSheet title="New rule" start={newRuleFor(app, botId ?? null)} onClose={() => setAdding(false)} />
      ) : null}
    </>
  );
}
