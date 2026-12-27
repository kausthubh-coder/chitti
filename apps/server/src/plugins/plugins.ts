import { botMayUsePlugin, plugin, pluginApp, pluginOn } from "@chitti/core/plugins.logic";
import { type ApprovalCard, CHAT_ORIGIN, type PluginId, type RuleKind } from "@chitti/core/protocol";
import type { Permissions } from "../approvals/permissions.ts";
import type { Cards } from "../cards/cards.ts";
import { actionDigest } from "../cards/execution.ts";
import type { EventLog } from "../events/eventLog.ts";
import type { ToolContext } from "../tools/gateway.ts";

export type PluginGate = ReturnType<typeof pluginGate>;

export function pluginGate(log: EventLog, cards: Cards, permissions: Permissions, newId: () => string) {
  const available = (id: PluginId) => (botId: string) => {
    const state = log.state();
    return pluginOn(state, id) && botMayUsePlugin(state.bots[botId]?.bot.apps ?? [], id);
  };
  return {
    available,
    used(id: PluginId, botId: string, tool: string, subject?: string) {
      log.append({
        type: "tool.used",
        use: { id: newId(), at: Date.now(), botId, app: pluginApp(id), tool, subject, outcome: "allowed" },
      });
    },
    async perform(
      id: PluginId,
      kind: RuleKind,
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
      const shown: ApprovalCard = {
        type: "approval",
        action: "other",
        confirm: "Allow",
        decline: "Don't",
        ...(always || ask.action === "merge"
          ? {}
          : { scope: { kinds: [kind], where: { type: "app" as const, app: pluginApp(id) } } }),
        ...card,
      };
      let ruling = await permissions.check(
        {
          botId,
          kinds: ask.action === "merge" ? [kind, "merge"] : [kind],
          place: { app: pluginApp(id) },
          origin: ctx.origin ?? CHAT_ORIGIN,
        },
        shown,
        { plugin: id, tool, ...card },
        ctx.signal,
        !!ctx.approval,
      );
      const stillAllowed = () => {
        const current = ruling.again();
        return (
          log.state().bots[botId]?.createdSeq === owner &&
          available(id)(botId) &&
          (current === "does" || (ruling.says === "asks" && current === "asks"))
        );
      };
      const execute = async () => {
        const result = await run();
        if (kind === "read" && !stillAllowed())
          throw new Error("Access changed during the read. The result was withheld.");
        return result;
      };
      if (!available(id)(botId) || ruling.says === "never") {
        record("refused");
        return permissions.refusal(ruling.rule, `use ${plugin(id)?.name ?? id} for this`);
      }
      const cardOf =
        !ctx.approval && !always && ruling.says === "does" ? permissions.letThrough(botId, shown, ruling) : null;
      if (ruling.says === "does" && ruling.request && !cardOf) ruling = { says: "asks", again: ruling.again };
      if (ctx.approval || ruling.says === "asks" || always) {
        const waiting = cards.askApproval(
          ctx,
          botId,
          shown,
          actionDigest({ plugin: id, tool, payload: await payload() }),
          { id: cardId, quiet, use: { app: pluginApp(id), tool } },
        );
        if (waiting) return waiting;
        record("approved");
        return execute();
      }
      record("allowed");
      try {
        return await execute();
      } catch (error) {
        if (cardOf) permissions.didNotFinish(botId, ruling, cardOf);
        throw error;
      }
    },
  };
}
