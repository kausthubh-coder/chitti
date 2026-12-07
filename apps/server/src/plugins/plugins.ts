import { botMayUsePlugin, plugin, pluginApp, pluginOn, pluginRuleFor } from "@chitti/core/plugins.logic";
import type { ApprovalCard, PluginId, ToolGroup } from "@chitti/core/protocol";
import { type Cards, UNANSWERED } from "../cards/cards.ts";
import { actionDigest, CHANGED, runApproved } from "../cards/execution.ts";
import type { EventLog } from "../events/eventLog.ts";

export type PluginGate = ReturnType<typeof pluginGate>;

export function pluginGate(log: EventLog, cards: Cards, newId: () => string) {
  return {
    available: (id: PluginId) => (botId: string) => {
      const state = log.state();
      return pluginOn(state, id) && botMayUsePlugin(state.bots[botId]?.bot.apps ?? [], id);
    },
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
      tool: string,
      ask: Pick<ApprovalCard, "title" | "rows" | "preview" | "about"> &
        Partial<Pick<ApprovalCard, "action" | "confirm">>,
      signal: AbortSignal,
      payload: () => unknown | Promise<unknown>,
      run: () => string | Promise<string>,
    ): Promise<string> {
      const record = (outcome: "allowed" | "approved" | "declined" | "refused") =>
        log.append({
          type: "tool.used",
          use: { id: newId(), at: Date.now(), botId, app: pluginApp(id), tool, outcome },
        });
      const rule = pluginRuleFor(log.state(), id, group);
      if (rule === "never") {
        record("refused");
        return `Kausthubh's rules don't allow "${plugin(id)?.groups[group] ?? group}". Tell him what you wanted to do instead.`;
      }
      if (rule === "ask") {
        const approvalSignal = cards.approvalSignal(botId, signal);
        const digest = async () => actionDigest({ plugin: id, tool, payload: await payload() });
        const { id: approvalId, answer } = await cards.askApproval(
          botId,
          { type: "approval", action: "other", confirm: "Allow", decline: "Don't", ...ask },
          await digest(),
          approvalSignal,
        );
        if (answer?.type !== "approve" || approvalSignal.aborted) {
          record("declined");
          return answer && !approvalSignal.aborted ? "Kausthubh said no. Don't do it." : UNANSWERED;
        }
        const actual = await digest();
        if (approvalSignal.aborted) return UNANSWERED;
        if (pluginRuleFor(log.state(), id, group) === "never") throw new Error(CHANGED);
        return runApproved(log, botId, approvalId, actual, () => {
          record("approved");
          return run();
        });
      }
      record("allowed");
      return run();
    },
  };
}
