import { canUse } from "@chitti/core/access.logic";
import type { Card, ToolUse } from "@chitti/core/protocol";
import { accountApprovalAction, GROUP_LABELS, ruleFor, toolGroup } from "@chitti/core/rules.logic";
import { z } from "zod";
import { type Cards, UNANSWERED } from "../cards/cards.ts";
import type { EventLog } from "../events/eventLog.ts";
import { defineTool } from "../tools/gateway.ts";
import { appKeyFor, CATALOG, parseToolAddress, type ToolAddress } from "./catalog.logic.ts";
import { emailFromRaw, gmailSendOf, rawOfDraft } from "./email.logic.ts";
import { ADMIN_INTEGRATION, type Executor } from "./executor.ts";

const MAX_RESULT = 12_000;
const DECLINED = "Kausthubh said no. Don't do it.";

export function gatewayTools(log: EventLog, cards: Cards, executor: Executor | null, newId: () => string) {
  const record = (use: Omit<ToolUse, "id" | "at">) =>
    log.append({ type: "tool.used", use: { ...use, id: newId(), at: Date.now() } });

  const list = defineTool({
    name: "account_tools",
    description:
      "List the accounts (Gmail, Drive, Calendar, GitHub, Notion, Slack, Linear, Cloudflare...) you may use through Chitti, or the tools of one account. An app can have several accounts, like gmail/personal and gmail/school. Call this before use_account.",
    input: z.object({
      app: z.string().optional().describe("An app ('gmail') or one account ('gmail/school') from the list"),
    }),
    async run({ app }, { botId }) {
      if (!executor) return "Chitti isn't connected to Executor on this Mac, so no accounts are available.";
      const botApps = log.state().bots[botId]?.bot.apps ?? [];
      if (!app) {
        const [integrations, connections] = await Promise.all([executor.integrations(), executor.connections()]);
        const lines = connections
          .filter((c) => integrations.some((i) => i.slug === c.integration))
          .map((c) => {
            const key = appKeyFor(c.integration);
            const name = integrations.find((i) => i.slug === c.integration)?.name ?? key;
            const allowed = canUse(botApps, key, c.name);
            const health = c.lastHealth?.status === "expired" ? " (expired; needs signing in again)" : "";
            return `- ${key}/${c.name}: ${name}${c.identityLabel ? `, ${c.identityLabel}` : ""}${health}${allowed ? "" : " (not allowed for you; ask Kausthubh to give you access)"}`;
          })
          .sort();
        return lines.length ? lines.join("\n") : "No accounts are connected yet.";
      }
      const [appKey, account] = app.split("/");
      const tools = (await executor.tools()).flatMap((t) => {
        const address = parseToolAddress(t.address);
        if (!address || address.app !== appKey || (account && address.account !== account)) return [];
        return canUse(botApps, address.app, address.account) ? [{ t, address }] : [];
      });
      if (!tools.length)
        return `You have no ${app} tools. Kausthubh can connect the account or give you access on the Connections screen.`;
      return tools
        .map(({ t, address }) => {
          const rule = ruleFor(log.state(), address.app, toolGroup(t.address));
          return `- ${t.address}${rule === "allow" ? "" : rule === "ask" ? " (asks Kausthubh first)" : " (not allowed)"}: ${(t.description ?? "").slice(0, 160)}`;
        })
        .join("\n");
    },
  });

  const use = defineTool({
    name: "use_account",
    description:
      "Call one tool of a connected account, by its full address from account_tools (it names the account, e.g. tools.gmail.org.school.gmail.users.messages.list). Chitti checks Kausthubh's rules: some tools run, some ask him first (you wait), some are never allowed.",
    input: z.object({
      tool: z.string().describe("The tool's full address from account_tools"),
      arguments: z.record(z.string(), z.unknown()).default({}),
      why: z
        .string()
        .max(200)
        .describe("One line for him if this needs his OK, e.g. 'Send the reply to Professor Lee'"),
    }),
    async run({ tool, arguments: args, why }, { botId, signal }) {
      if (!executor) return "Chitti isn't connected to Executor on this Mac.";
      const address = parseToolAddress(tool);
      if (!address) return `${tool} isn't a tool address. Use a full address from account_tools.`;
      const { app, account } = address;
      if (address.integration === ADMIN_INTEGRATION) return "Bots can't manage Executor itself.";
      const bot = log.state().bots[botId]?.bot;
      if (!canUse(bot?.apps ?? [], app, account)) {
        record({ botId, app, tool, outcome: "refused" });
        return `You can't use ${app}/${account}. Kausthubh can give you access on the Connections screen.`;
      }
      const group = toolGroup(tool);
      const rule = ruleFor(log.state(), app, group);
      if (rule === "never") {
        record({ botId, app, tool, outcome: "refused" });
        return `Kausthubh's rules don't allow "${GROUP_LABELS[group]}" on ${app}. Tell him what you wanted to do instead.`;
      }
      let outcome: ToolUse["outcome"] = "allowed";
      const sensitiveAction = accountApprovalAction(tool);
      const action = sensitiveAction === "other" && group === "send" ? "send" : sensitiveAction;
      const rows: [string, string][] = [
        ["Account", `${app}/${account}`],
        ["Tool", address.method],
      ];
      if (rule === "ask") {
        const raw = group === "send" && app === "gmail" ? await rawOf(address, args) : null;
        const email = raw ? emailFromRaw(raw) : null;
        const card: Card = email
          ? {
              type: "approval",
              action: "send",
              title: why || `Send "${email.subject}"?`,
              rows: [],
              about: { kind: "email", email: { ...email, from: email.from ?? (await identityOf(address)) } },
              confirm: "Send",
              decline: "Don't",
            }
          : {
              type: "approval",
              action,
              title: why || `Let ${botId} use ${tool}?`,
              rows,
              confirm: "Allow",
              decline: "Don't",
            };
        const answer = await cards.ask(botId, card, signal);
        if (answer?.type !== "approve") {
          record({ botId, app, tool, outcome: "declined" });
          return answer ? DECLINED : UNANSWERED;
        }
        if (email && (await rawOf(address, args)) !== raw) {
          record({ botId, app, tool, outcome: "refused" });
          return "The draft changed after Kausthubh saw it, so it wasn't sent. Ask him again with the new draft.";
        }
        outcome = "approved";
      }
      try {
        let result = await executor.call(address.path, args);
        while (result.status === "paused") {
          const { executionId, approval } = result;
          if (!executionId) throw new Error("Executor paused without an approval ID.");
          if (!approval) {
            await executor.resume(executionId, "decline");
            throw new Error("Executor asked for input that this approval card can't collect.");
          }
          const answer = await cards.ask(
            botId,
            { type: "approval", action, title: approval, rows, confirm: "Approve", decline: "Don't" },
            signal,
          );
          if (answer?.type !== "approve" || signal.aborted) {
            await executor.resume(executionId, "decline");
            outcome = "declined";
            throw new Error(answer?.type === "decline" ? DECLINED : UNANSWERED);
          }
          result = await executor.resume(executionId, "accept");
          outcome = "approved";
        }
        if (result.providerError) {
          const label = `${account} ${CATALOG.find((entry) => entry.key === app)?.name ?? app}`;
          const { code, status } = result.providerError;
          if (code === "oauth_reauth_required") throw new Error(`${label} needs signing in again.`);
          if (code === "rate_limited" || status === 429) throw new Error(`${label} is receiving too many requests.`);
          throw new Error(`${label} couldn't complete the call.`);
        }
        const text = result.text.length > MAX_RESULT ? `${result.text.slice(0, MAX_RESULT)}\n…(cut)` : result.text;
        if (result.isError) throw new Error(text);
        return text;
      } catch (error) {
        if (outcome !== "declined") outcome = "failed";
        throw error;
      } finally {
        record({ botId, app, tool, outcome });
      }
    },
  });

  async function rawOf(address: ToolAddress, args: Record<string, unknown>): Promise<string | null> {
    const send = gmailSendOf(address.method, args);
    if (!send || !executor) return null;
    return "raw" in send
      ? send.raw
      : rawOfDraft(
          (
            await executor
              .call(address.path.replace(/drafts\.send$/, "drafts.get"), {
                userId: "me",
                id: send.draftId,
                format: "raw",
              })
              .catch(() => null)
          )?.text ?? "",
        ) || null;
  }

  async function identityOf(address: ToolAddress): Promise<string> {
    const connections = (await executor?.connections().catch(() => [])) ?? [];
    const found = connections.find((c) => c.integration === address.integration && c.name === address.account);
    return found?.identityLabel ?? `${address.app}/${address.account}`;
  }

  return [list, use];
}
