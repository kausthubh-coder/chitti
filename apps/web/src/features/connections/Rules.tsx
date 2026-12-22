import type { RuleAction } from "@chitti/core/protocol";
import { RULE_CHOICES } from "@chitti/core/rules.logic";
import { sharedRules } from "@chitti/core/sharing.logic";
import { watchesStoppedBy } from "@chitti/core/signals.logic";
import { useChitti } from "../../lib/store";
import { useSave } from "../../lib/useSave";
import { Group, PickRow, Problem } from "../../ui/kit";

export function SharedRules({ app, name }: { app: string; name: string }) {
  const { state } = useChitti();
  const { off, problem, save } = useSave();
  const rules = sharedRules(state, app);
  const read = rules.find((rule) => rule.group === "read")?.current ?? "allow";
  const stopped = read === "allow" ? 0 : watchesStoppedBy(state, app);
  return (
    <>
      <Group
        label="What they may do"
        help={
          <>
            These rules are for every bot that uses {name}.
            {stopped
              ? ` ${stopped === 1 ? "One routine has" : `${stopped} routines have`} stopped, because reading isn't set to Does it.`
              : null}
          </>
        }
      >
        {rules.map(({ group, label, current, fixed }) => (
          <PickRow
            key={group}
            title={label}
            name={`${label}, ${name}`}
            options={fixed ? RULE_CHOICES.filter(({ value }) => value === "ask") : RULE_CHOICES}
            picked={current}
            disabled={off}
            onPick={(action) => save({ type: "rule.set", app, group, action: action as RuleAction })}
          />
        ))}
      </Group>
      <Problem>{problem}</Problem>
    </>
  );
}
