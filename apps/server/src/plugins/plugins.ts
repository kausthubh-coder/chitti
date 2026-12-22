import { botMayUsePlugin, plugin, pluginApp, pluginOn, pluginRuleFor } from "@chitti/core/plugins.logic";
import type { ApprovalCard, PluginId, ToolGroup } from "@chitti/core/protocol";
import type { Cards } from "../cards/cards.ts";
import { actionDigest } from "../cards/execution.ts";
import type { EventLog } from "../events/eventLog.ts";
import type { ToolContext } from "../tools/gateway.ts";

export type PluginGate = ReturnType<typeof pluginGate>;

export function pluginGate(log: EventLog, cards: Cards, newId: () => string) {
  const available = (id: PluginId) => (botId: string) => {
    const state = log.state();
    return pluginOn(state, id) && botMayUsePlugin(state.bots[botId]?.bot.apps ?? [], id);
  };
  return {
    available,
    used(id: PluginId, botId: string, tool: string) {
      log.append({
        type: "tool.used",
        use: { id: newId(), at: Date.now(), botId, app: pluginApp(id), tool, outcome: "allowed" },
      });
    },
    async perform(
      id: PluginId,
      group: ToolGroup,
      botId: string,
      ctx: ToolContext,
      ask: Pick<ApprovalCard, "title" | "rows" | "preview" | "about"> &
        Partial<Pick<ApprovalCard, "action" | "confirm">> & { always?: true; quiet?: true; cardId?: string },
      payload: () => unknown | Promise<unknown>,
      run: () => string | Promise<string>,
    ): Promise<string> {
      const { always, quiet, cardId, ...card } = ask;
      const tool = ctx.call?.tool ?? id;
      const record = (outcome: "allowed" | "approved" | "refused") =>
        log.append({
          type: "tool.used",
          use: { id: newId(), at: Date.now(), botId, app: pluginApp(id), tool, outcome },
        });
      const owner = log.state().bots[botId]?.createdSeq;
      const rule = pluginRuleFor(log.state(), id, group);
      const stillAllowed = () => {
        const current = pluginRuleFor(log.state(), id, group);
        return (
          log.state().bots[botId]?.createdSeq === owner &&
          available(id)(botId) &&
          (current === "allow" || (rule === "ask" && current === "ask"))
        );
      };
      const execute = async () => {
        const result = await run();
        if (group === "read" && !stillAllowed())
          throw new Error("Access changed during the read. The result was withheld.");
        return result;
      };
      if (!available(id)(botId) || rule === "never") {
        record("refused");
        return `Kausthubh's rules don't allow "${plugin(id)?.groups[group] ?? group}". Tell him what you wanted to do instead.`;
      }
      if (ctx.approval || rule === "ask" || ask.action === "merge" || always) {
        const waiting = cards.askApproval(
          ctx,
          botId,
          { type: "approval", action: "other", confirm: "Allow", decline: "Don't", ...card },
          actionDigest({ plugin: id, tool, payload: await payload() }),
          { id: cardId, quiet, use: { app: pluginApp(id), tool } },
        );
        if (waiting) return waiting;
        record("approved");
        return execute();
      }
      record("allowed");
      return execute();
    },
  };
}
