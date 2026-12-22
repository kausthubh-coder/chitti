import type { RuleSays } from "@chitti/core/protocol";
import { watchesStoppedBy } from "@chitti/core/signals.logic";
import { useChitti } from "../lib/store";
import { useTheme } from "../lib/theme";
import { T } from "./kit";

export function StoppedWatches({ app, rule }: { app: string; rule: RuleSays }) {
  const { c } = useTheme();
  const { state } = useChitti();
  const count = rule === "does" ? 0 : watchesStoppedBy(state, app);
  if (!count) return null;
  return (
    <T v="meta" color={c.need}>
      {rule === "asks" ? "Asks you" : "Never"} stops {count} {count === 1 ? "watch" : "watches"}: they only run on Does
      it.
    </T>
  );
}
