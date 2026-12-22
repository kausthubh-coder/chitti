import type { RuleSays } from "@chitti/core/protocol";
import { appRuleCommand, SAYS_CHOICES } from "@chitti/core/rules.logic";
import { sharedRules } from "@chitti/core/sharing.logic";
import { watchesStoppedBy } from "@chitti/core/signals.logic";
import { useChitti } from "../../lib/store";
import { useSave } from "../../lib/useSave";
import { Group, PickRow, Problem } from "../../ui/kit";

export function SharedRules({ app, name }: { app: string; name: string }) {
  const { state } = useChitti();
  const { off, problem, save } = useSave();
  const rules = sharedRules(state, app);
  const read = rules.find((rule) => rule.kind === "read")?.current ?? "does";
  const stopped = read === "does" ? 0 : watchesStoppedBy(state, app);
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
        {rules.map(({ kind, label, current, fixed }) => (
          <PickRow
            key={kind}
            title={label}
            name={`${label}, ${name}`}
            options={fixed ? SAYS_CHOICES.filter(({ value }) => value === "asks" || value === current) : SAYS_CHOICES}
            picked={current}
            disabled={off}
            onPick={(says) => save(appRuleCommand(state.rules, app, kind, says as RuleSays))}
          />
        ))}
      </Group>
      <Problem>{problem}</Problem>
    </>
  );
}
