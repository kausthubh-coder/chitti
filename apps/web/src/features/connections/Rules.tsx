import { PHONE_KIND_LABELS, phoneKinds, pluginOfApp } from "@chitti/core/phone.logic";
import { chittiPluginOfApp, pluginKinds } from "@chitti/core/plugins.logic";
import type { AppState, RuleKind, RuleSays } from "@chitti/core/protocol";
import { ACCOUNT_KIND_LABELS, ACCOUNT_KINDS, appRuleCommand, SAYS_CHOICES, saysFor } from "@chitti/core/rules.logic";
import { watchesStoppedBy } from "@chitti/core/signals.logic";
import { useChitti } from "../../lib/store";
import { useSave } from "../../lib/useSave";
import { Group, PickRow, Problem } from "../../ui/kit";

type SharedRule = { kind: RuleKind; label: string; current: RuleSays; fixed: boolean };

function sharedRules(state: AppState, app: string): SharedRule[] {
  const phone = pluginOfApp(app);
  const plugin = chittiPluginOfApp(app);
  const labels: [RuleKind, string][] = phone
    ? phoneKinds(phone).map((kind) => [kind, PHONE_KIND_LABELS[kind]!])
    : plugin
      ? pluginKinds(plugin).map((kind) => [kind, plugin.kinds[kind]!])
      : ACCOUNT_KINDS.map((kind) => [kind, ACCOUNT_KIND_LABELS[kind]]);
  return labels.map(([kind, label]) => ({
    kind,
    label,
    current: saysFor(state, app, kind),
    fixed: kind === "send" && !phone && !plugin,
  }));
}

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
