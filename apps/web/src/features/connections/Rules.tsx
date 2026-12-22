import { PHONE_GROUP_LABELS, phoneRuleFor, pluginGroups, pluginOfApp } from "@chitti/core/phone.logic";
import { chittiPluginOfApp, pluginRuleFor, pluginRuleGroups } from "@chitti/core/plugins.logic";
import type { AppState, RuleAction, ToolGroup } from "@chitti/core/protocol";
import { GROUP_LABELS, RULE_CHOICES, ruleFor } from "@chitti/core/rules.logic";
import { watchesStoppedBy } from "@chitti/core/signals.logic";
import { useChitti } from "../../lib/store";
import { useSave } from "../../lib/useSave";
import { Group, PickRow, Problem } from "../../ui/kit";

type SharedRule = { group: ToolGroup; label: string; current: RuleAction; fixed: boolean };

export function sharedRules(state: AppState, app: string): SharedRule[] {
  const phone = pluginOfApp(app);
  const plugin = chittiPluginOfApp(app);
  if (phone)
    return pluginGroups(phone).map((group) => ({
      group,
      label: PHONE_GROUP_LABELS[group],
      current: phoneRuleFor(state, phone.id, group),
      fixed: false,
    }));
  if (plugin)
    return pluginRuleGroups(plugin).map((group) => ({
      group,
      label: plugin.groups[group]!,
      current: pluginRuleFor(state, plugin.id, group),
      fixed: false,
    }));
  return (["read", "write", "send", "delete"] as const).map((group) => ({
    group,
    label: GROUP_LABELS[group],
    current: ruleFor(state, app, group),
    fixed: group === "send",
  }));
}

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
