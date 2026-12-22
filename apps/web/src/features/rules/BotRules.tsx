import { botName } from "@chitti/core/bots.logic";
import { siteOff } from "@chitti/core/logins.logic";
import type { Bot } from "@chitti/core/protocol";
import { ruleGroups } from "@chitti/core/ruleEdit.logic";
import { loginAccessFor } from "@chitti/core/rules.logic";
import { useChitti } from "../../lib/store";
import { useSave } from "../../lib/useSave";
import { Group, Problem, Row } from "../../ui/kit";
import { MacAccess } from "../bots/CanUse";
import { useConnections } from "../connections/useConnections";
import { AddRule } from "./AddRule";
import { RuleRows } from "./RuleRows";

export function useBotRules(bot: Bot) {
  const { state } = useChitti();
  const view = useConnections();
  const groups = ruleGroups(state, bot.id);
  const logins = (view?.logins ?? []).filter(
    (login) => loginAccessFor(state, bot.id, login.id) === "allow" && !siteOff(state, login.site),
  );
  const count = groups.reduce((sum, { rules }) => sum + rules.length, logins.length);
  return {
    own: groups.find(({ botId }) => botId)?.rules ?? [],
    every: groups.find(({ botId }) => !botId),
    logins,
    count,
  };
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
      {every ? (
        <Group label="Every bot">
          <RuleRows rules={every.rules} />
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
                <button
                  type="button"
                  className="ksmall"
                  disabled={off}
                  aria-label={`Ask me before it signs in to ${login.host}`}
                  onClick={() => save({ type: "login.access", botId: bot.id, login: login.id, access: "ask" })}
                >
                  Ask me
                </button>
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
