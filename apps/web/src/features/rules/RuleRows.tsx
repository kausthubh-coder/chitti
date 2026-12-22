import type { Rule } from "@chitti/core/protocol";
import { lastUsed, sentenceIn } from "@chitti/core/ruleEdit.logic";
import { CircleHelp, CircleX, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { useChitti, useNow } from "../../lib/store";
import { OpenRow } from "../../ui/kit";
import { RuleSheet } from "./RuleSheet";

const ICONS = { does: ShieldCheck, asks: CircleHelp, never: CircleX };

export function RuleRows({ rules }: { rules: Rule[] }) {
  const { state } = useChitti();
  const now = useNow(60_000);
  const [open, setOpen] = useState<Rule | null>(null);
  return (
    <>
      {rules.map((rule) => (
        <OpenRow
          key={rule.id}
          icon={ICONS[rule.says]}
          title={sentenceIn(state, rule)}
          sub={lastUsed(rule, now)}
          part={rule.id}
          onOpen={() => setOpen(rule)}
        />
      ))}
      {open ? <RuleSheet start={draftOf(open)} rule={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

export const draftOf = ({ id: _, savedAt: __, usedAt: ___, ...draft }: Rule) => draft;
