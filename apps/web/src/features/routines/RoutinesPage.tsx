import { nameOf } from "@chitti/core/bots.logic";
import { ROUTINE_GROUPS, routineRows } from "@chitti/core/routineList.logic";
import { revealMessage } from "../../lib/reveal";
import { navigate } from "../../lib/router";
import { useChitti, useNow } from "../../lib/store";
import { useSave } from "../../lib/useSave";
import { EmptyPage, Group, OpenRow, OpenSwitchRow, Problem } from "../../ui/kit";
import { Frame } from "../settings/Frame";
import { RoutinePage } from "./RoutinePage";

const lines = (texts: string[]) => texts.map((text) => <span key={text}>{text}</span>);

export const RoutinesPage = ({ item }: { item?: string }) =>
  item ? <OneRoutine key={item} id={item} /> : <AllRoutines />;

function AllRoutines() {
  const { state, hasState } = useChitti();
  const now = useNow(60_000);
  const { off, problem, save } = useSave();
  const rows = routineRows(state, now);
  return (
    <Frame title="Routines">
      <Problem>{problem}</Problem>
      {ROUTINE_GROUPS.map(({ group, label }) => {
        const shown = rows.filter((row) => row.group === group);
        return shown.length ? (
          <Group key={group} label={label}>
            {shown.map(({ routine, when, status, problems }) => (
              <OpenSwitchRow
                key={routine.id}
                bot={state.bots[routine.botId]}
                title={routine.title}
                sub={lines([when, status].filter(Boolean))}
                bad={problems.length ? lines(problems) : undefined}
                onOpen={() => navigate({ name: "routines", item: routine.id })}
                on={routine.enabled}
                name={`${routine.title}, ${nameOf(state, routine.botId)}`}
                disabled={off}
                onChange={(enabled) => save({ type: "routine.update", routineId: routine.id, patch: { enabled } })}
              />
            ))}
          </Group>
        ) : null;
      })}
      {rows.length ? null : hasState ? (
        <EmptyPage title="No routines yet">
          <p>Ask a bot in its chat, like "every Sunday, tell me what renews this week".</p>
        </EmptyPage>
      ) : (
        <p className="none">Loading…</p>
      )}
    </Frame>
  );
}

function OneRoutine({ id }: { id: string }) {
  const { state, hasState } = useChitti();
  const now = useNow(60_000);
  const row = routineRows(state, now).find(({ routine }) => routine.id === id);
  if (!row)
    return (
      <Frame title="Routine" parent={{ name: "routines" }}>
        <p className="none">{hasState ? "This routine is gone." : "Loading…"}</p>
      </Frame>
    );
  const { routine, waitingCard } = row;
  return (
    <Frame title={routine.title} parent={{ name: "routines" }}>
      <Group>
        <OpenRow
          bot={state.bots[routine.botId]}
          title={nameOf(state, routine.botId)}
          sub={waitingCard ? undefined : "Open its chat"}
          bad={waitingCard ? "Waiting for you. Open its chat to answer." : undefined}
          onOpen={() => {
            if (waitingCard) revealMessage(routine.botId, waitingCard);
            navigate({ name: "bot", botId: routine.botId });
          }}
        />
      </Group>
      <RoutinePage routine={routine} onGone={() => navigate({ name: "routines" }, true)} />
    </Frame>
  );
}
