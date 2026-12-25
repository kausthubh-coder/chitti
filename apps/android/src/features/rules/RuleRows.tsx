import type { Rule } from "@chitti/core/protocol";
import { draftOf, lastUsed, sentenceIn } from "@chitti/core/ruleEdit.logic";
import { CircleHelp, CircleX, ShieldCheck } from "lucide-react-native";
import { useState } from "react";
import { useFromChitti, useNow } from "../../lib/store";
import { OpenRow } from "../../ui/rows";
import { RuleSheet } from "./RuleSheet";

const ICONS = { does: ShieldCheck, asks: CircleHelp, never: CircleX };

export function RuleRows({ rules }: { rules: Rule[] }) {
  const titles = useFromChitti(({ state }) => rules.map((rule) => sentenceIn(state, rule)));
  const now = useNow(60_000);
  const [open, setOpen] = useState<Rule | null>(null);
  return (
    <>
      {rules.map((rule, i) => (
        <OpenRow
          key={rule.id}
          icon={ICONS[rule.says]}
          title={titles[i]!}
          sub={lastUsed(rule, now)}
          onOpen={() => setOpen(rule)}
        />
      ))}
      {open ? <RuleSheet start={draftOf(open)} rule={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}
