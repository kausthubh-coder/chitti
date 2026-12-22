import { ruleGroups } from "@chitti/core/ruleEdit.logic";
import { useChitti } from "../../lib/store";
import { Page } from "../../ui/Page";
import { Group, Lead } from "../../ui/rows";
import { AddRule } from "./AddRule";
import { RuleRows } from "./RuleRows";

export function RulesPage() {
  const { state } = useChitti();
  return (
    <Page title="Rules">
      <Lead>
        What your bots do without asking. With no rule, reading and drafts go ahead and everything else asks you.
        Deleting in your accounts is off. Paying and merging code always ask.
      </Lead>
      {ruleGroups(state).map(({ botId, label, rules }) => (
        <Group key={botId ?? ""} label={label}>
          <RuleRows rules={rules} />
        </Group>
      ))}
      <Group help="You can also just tell a bot, like “stop asking me before you submit job applications”.">
        <AddRule botId={null} />
      </Group>
    </Page>
  );
}
