import type { RuleAction } from "@chitti/core/protocol";
import { watchesStoppedBy } from "@chitti/core/signals.logic";
import { useChitti } from "../lib/store";
import { useTheme } from "../lib/theme";
import { T } from "./kit";

export function StoppedWatches({ app, rule }: { app: string; rule: RuleAction }) {
  const { c } = useTheme();
  const { state } = useChitti();
  const count = rule === "allow" ? 0 : watchesStoppedBy(state, app);
  if (!count) return null;
  return (
    <T v="meta" color={c.need}>
      {rule === "ask" ? "Ask" : "Never"} stops {count} {count === 1 ? "watch" : "watches"}: they only run on Allow.
    </T>
  );
}
