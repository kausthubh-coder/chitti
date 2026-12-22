import { ruleGroups } from "@chitti/core/ruleEdit.logic";
import { useChitti } from "../../lib/store";
import { Group } from "../../ui/kit";
import { Frame } from "../settings/Frame";
import { AddRule } from "./AddRule";
import { RuleRows } from "./RuleRows";

export function RulesPage() {
  const { state } = useChitti();
  const groups = ruleGroups(state);
  return (
    <Frame title="Rules">
      <p className="lead">
        What your bots do without asking. With no rule, reading and drafts go ahead and everything else asks you.
        Deleting in your accounts is off. Paying and merging code always ask.
      </p>
      {groups.map(({ botId, label, rules }) => (
        <Group key={botId ?? ""} label={label}>
          <RuleRows rules={rules} />
        </Group>
      ))}
      <Group help="You can also just tell a bot, like “stop asking me before you submit job applications”.">
        <AddRule botId={null} />
      </Group>
    </Frame>
  );
}
