import { botName } from "@chitti/core/bots.logic";
import type { Bot } from "@chitti/core/protocol";
import { rulesOfBot } from "@chitti/core/ruleEdit.logic";
import { useChitti } from "../../lib/store";
import { useSave } from "../../lib/useSave";
import { Group, Problem, Row, Small } from "../../ui/rows";
import { MacAccess } from "../bots/CanUse";
import { useConnectionsView } from "../connections/connectionsApi";
import { AddRule } from "./AddRule";
import { RuleRows } from "./RuleRows";

export function useBotRules(bot: Bot) {
  const { state } = useChitti();
  return rulesOfBot(state, bot.id, useConnectionsView()?.logins ?? []);
}

export function BotRules({ bot }: { bot: Bot }) {
  const { own, every, logins } = useBotRules(bot);
  const { off, problem, save } = useSave();
  return (
    <>
      <Group
        label={`Just ${botName(bot)}`}
        help="With no rule, reading and drafts go ahead and everything else asks you. Paying and merging code always ask."
      >
        <RuleRows rules={own} />
        <AddRule botId={bot.id} />
      </Group>
      {every.length ? (
        <Group label="Every bot">
          <RuleRows rules={every} />
        </Group>
      ) : null}
      {logins.length ? (
        <Group label="Signs in without asking">
          {logins.map((login) => (
            <Row
              key={login.id}
              title={login.host}
              sub={login.account}
              end={
                <Small
                  title="Ask me"
                  label={`Ask me before it signs in to ${login.host}`}
                  disabled={off}
                  onPress={() => save({ type: "login.access", botId: bot.id, login: login.id, access: "ask" })}
                />
              }
            />
          ))}
        </Group>
      ) : null}
      <Problem>{problem}</Problem>
      <MacAccess bot={bot} />
    </>
  );
}
