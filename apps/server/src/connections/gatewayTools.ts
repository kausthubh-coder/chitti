import type { Card, ToolUse } from "@chitti/core/protocol";
import { GROUP_LABELS, ruleFor, toolGroup } from "@chitti/core/rules.logic";
import { z } from "zod";
import type { Cards } from "../cards/cards.ts";
import type { EventLog } from "../events/eventLog.ts";
import { defineTool } from "../tools/gateway.ts";
import { ADMIN_INTEGRATION, type Executor } from "./executor.ts";

const MAX_RESULT = 12_000;

export function gatewayTools(log: EventLog, cards: Cards, executor: Executor | null, newId: () => string) {
  const record = (use: Omit<ToolUse, "id" | "at">) =>
    log.append({ type: "tool.used", use: { ...use, id: newId(), at: Date.now() } });

  const list = defineTool({
    name: "account_tools",
    description:
      "List the accounts (Gmail, Drive, Calendar, GitHub, Notion, Slack, Linear, Cloudflare...) you may use through Chitti, or the tools of one account. Call this before use_account.",
    input: z.object({ app: z.string().optional().describe("An account slug from the list, e.g. 'gmail'") }),
    async run({ app }, { botId }) {
      if (!executor) return "Chitti isn't connected to Executor on this Mac, so no accounts are available.";
      const bot = log.state().bots[botId]?.bot;
      const allowed = new Set(bot?.apps ?? []);
      const integrations = await executor.integrations();
      if (!app) {
        const lines = integrations.map(
          (i) =>
            `- ${i.slug}: ${i.name}${allowed.has(i.slug) ? "" : " (not allowed for you; ask Kausthubh to give you access)"}`,
        );
        return lines.length ? lines.join("\n") : "No accounts are connected yet.";
      }
      if (!allowed.has(app)) return `You can't use ${app}. Kausthubh can give you access on the Connections screen.`;
      const tools = await executor.tools(app);
      if (!tools.length) return `${app} has no tools yet; the account may need to be connected.`;
      return tools
        .map((t) => {
          const rule = ruleFor(log.state(), app, toolGroup(t.address));
          return `- ${t.address}${rule === "allow" ? "" : rule === "ask" ? " (asks Kausthubh first)" : " (not allowed)"}: ${(t.description ?? "").slice(0, 160)}`;
        })
        .join("\n");
    },
  });

  const use = defineTool({
    name: "use_account",
    description:
      "Call one tool of a connected account, by its address from account_tools. Chitti checks Kausthubh's rules: some tools run, some ask him first (you wait), some are never allowed.",
    input: z.object({
      tool: z.string().describe("The tool's address, e.g. 'gmail.users.messages.list'"),
      arguments: z.record(z.string(), z.unknown()).default({}),
      why: z
        .string()
        .max(200)
        .describe("One line for him if this needs his OK, e.g. 'Send the reply to Professor Lee'"),
    }),
    async run({ tool, arguments: args, why }, { botId, signal }) {
      if (!executor) return "Chitti isn't connected to Executor on this Mac.";
      const app = tool.split(".")[0] ?? "";
      if (app === ADMIN_INTEGRATION) return "Bots can't manage Executor itself.";
      const bot = log.state().bots[botId]?.bot;
      if (!bot?.apps.includes(app)) {
        record({ botId, app, tool, outcome: "refused" });
        return `You can't use ${app}. Kausthubh can give you access on the Connections screen.`;
      }
      const group = toolGroup(tool);
      const rule = ruleFor(log.state(), app, group);
      if (rule === "never") {
        record({ botId, app, tool, outcome: "refused" });
        return `Kausthubh's rules don't allow "${GROUP_LABELS[group]}" on ${app}. Tell him what you wanted to do instead.`;
      }
      let outcome: ToolUse["outcome"] = "allowed";
      if (rule === "ask") {
        const card: Card = {
          type: "approval",
          action: group === "send" ? "send" : "other",
          title: why || `Let ${botId} use ${tool}?`,
          rows: [
            ["Account", app],
            ["Tool", tool.split(".").slice(1).join(".")],
          ],
          confirm: "Allow",
          decline: "Don't",
        };
        const answer = await cards.ask(botId, card, signal);
        if (answer?.type !== "approve") {
          record({ botId, app, tool, outcome: "declined" });
          return answer ? "Kausthubh said no. Don't do it." : "No answer yet. Tell him you're waiting on his OK.";
        }
        outcome = "approved";
      }
      try {
        let result = await executor.call(tool, args);
        if (result.status === "paused" && result.executionId)
          result = await executor.resume(result.executionId, "accept");
        record({ botId, app, tool, outcome: result.isError ? "failed" : outcome });
        return result.text.length > MAX_RESULT ? `${result.text.slice(0, MAX_RESULT)}\n…(cut)` : result.text;
      } catch (error) {
        record({ botId, app, tool, outcome: "failed" });
        throw error;
      }
    },
  });

  return [list, use];
}
