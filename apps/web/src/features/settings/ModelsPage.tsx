import { botName } from "@chitti/core/bots.logic";
import { ownModels } from "@chitti/core/modelSettings.logic";
import { useOrderedBots } from "../../lib/bots";
import { navigate } from "../../lib/router";
import { useChitti } from "../../lib/store";
import { Group, OpenRow } from "../../ui/kit";
import { ModelChoice, ModelRows } from "../bots/BotChoices";
import { Frame } from "./Frame";

export function ModelsPage({ item }: { item?: string }) {
  const { state } = useChitti();
  const own = useOrderedBots(state).filter((row) => ownModels(row.state.bot));
  const bot = item ? state.bots[item]?.bot : undefined;
  if (bot)
    return (
      <Frame title={`${botName(bot)}'s model`} parent={{ name: "models" }}>
        <ModelChoice bot={bot} />
      </Frame>
    );
  return (
    <Frame title="Models">
      <p className="lead">Every bot uses these unless you choose something else in its profile.</p>
      <ModelRows models={state.models} command={(models) => ({ type: "models.set", models })} />
      {own.length ? (
        <Group label="Bots with their own choice">
          {own.map(({ id, state: s }) => (
            <OpenRow
              key={id}
              bot={s}
              title={botName(s.bot)}
              sub={ownModels(s.bot)}
              onOpen={() => navigate({ name: "models", item: id })}
            />
          ))}
        </Group>
      ) : null}
    </Frame>
  );
}
