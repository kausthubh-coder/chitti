import { botName } from "@chitti/core/bots.logic";
import { pluginOfApp } from "@chitti/core/phone.logic";
import type { ConnectionsView } from "@chitti/core/protocol";
import { accessTo } from "@chitti/core/sharing.logic";
import { useChitti } from "../../lib/store";
import { useSave } from "../../lib/useSave";
import { Group, Note, Problem, SwitchRow } from "../../ui/rows";

export function WhoMayUse({ item, view }: { item: string; view: ConnectionsView | null }) {
  const { state } = useChitti();
  const { off, problem, save } = useSave();
  const { may, change } = accessTo(state, view, item);
  const bots = Object.values(state.bots);
  return (
    <>
      <Group label="Who may use it" help={pluginOfApp(item) ? "Any other bot shows you a card first." : undefined}>
        {bots.length ? (
          bots.map((s) => (
            <SwitchRow
              key={s.bot.id}
              bot={s}
              title={botName(s.bot)}
              on={may(s.bot)}
              disabled={off}
              onChange={(on) => save(change(s.bot, on))}
            />
          ))
        ) : (
          <Note>No bots yet.</Note>
        )}
      </Group>
      <Problem>{problem}</Problem>
    </>
  );
}
