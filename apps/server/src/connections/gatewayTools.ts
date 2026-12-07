import { canUse } from "@chitti/core/access.logic";
import type { AccountHealth, Card, ToolUse } from "@chitti/core/protocol";
import { accountApprovalAction, GROUP_LABELS, isPlainRead, ruleFor, toolGroup } from "@chitti/core/rules.logic";
import { z } from "zod";
import { type Cards, UNANSWERED } from "../cards/cards.ts";
import type { EventLog } from "../events/eventLog.ts";
import { defineTool } from "../tools/gateway.ts";
import { appKeyFor, CATALOG, isCustomMcp, parseToolAddress, type ToolAddress } from "./catalog.logic.ts";
import { emailFromRaw, type GmailSend, gmailSendOf, rawOfDraft } from "./email.logic.ts";
import { ADMIN_INTEGRATION, type CallResult, type Executor } from "./executor.ts";
import { accountProblem, mergeHealth } from "./health.logic.ts";
import { recordHealth } from "./health.ts";

const MAX_RESULT = 12_000;
const DECLINED = "Kausthubh said no. Don't do it.";
const WORKING_REFRESH_MS = 60_000;
const CHANGED_DRAFT = "The draft changed after Kausthubh saw it, so it wasn't sent. Ask him again with the new draft.";

export function gatewayTools(log: EventLog, cards: Cards, executor: Executor | null, newId: () => string) {
  const record = (use: Omit<ToolUse, "id" | "at">) =>
    log.append({ type: "tool.used", use: { ...use, id: newId(), at: Date.now() } });

  function accountRule(address: ToolAddress, tool: string, group: ReturnType<typeof toolGroup>, custom: boolean) {
    const state = log.state();
    const rule = ruleFor(state, address.app, group, custom);
    if (custom && group === "read" && !isPlainRead(tool) && rule !== "never")
      return { group: "write" as const, rule: ruleFor(state, address.app, "write", true) };
    return { group, rule };
  }

  function markHealth({ app, account }: ToolAddress, health: AccountHealth, botId: string) {
    const at = Date.now();
    const previous = log.state().accountHealth[`${app}/${account}`];
    if (health === "working" && previous?.health === "working" && at - previous.at < WORKING_REFRESH_MS) return;
    const label = CATALOG.find((entry) => entry.key === app)?.name ?? app;
    recordHealth(log, newId, app, account, { health, problem: accountProblem(label, health, at), at }, botId);
  }

  async function accountCall(
    address: ToolAddress,
    botId: string,
    run: () => Promise<CallResult>,
    trackSuccess: boolean,
    signal?: AbortSignal,
  ) {
    let response: CallResult;
    try {
      response = await run();
    } catch (error) {
      if (!signal?.aborted || error !== signal.reason) markHealth(address, "failing", botId);
      throw error;
    }
    if (response.status === "completed") {
      if (response.providerError) {
        const { code } = response.providerError;
        markHealth(
          address,
          code === "oauth_reauth_required" || code === "connection_rejected" ? "signin" : "failing",
          botId,
        );
      } else if (!response.isError && trackSuccess) markHealth(address, "working", botId);
    }
    return response;
  }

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
        const records = log.state().accountHealth;
        const lines = connections
          .filter((c) => integrations.some((i) => i.slug === c.integration))
          .map((c) => {
            const key = appKeyFor(c.integration);
            const name = integrations.find((i) => i.slug === c.integration)?.name ?? key;
            const allowed = canUse(botApps, key, c.name);
            const { health } = mergeHealth(name, c.lastHealth, records[`${key}/${c.name}`]);
            const status =
              health === "signin" ? " (expired; needs signing in again)" : health === "failing" ? " (failing)" : "";
            return `- ${key}/${c.name}: ${name}${c.identityLabel ? `, ${c.identityLabel}` : ""}${status}${allowed ? "" : " (not allowed for you; ask Kausthubh to give you access)"}`;
          })
          .sort();
        return lines.length ? lines.join("\n") : "No accounts are connected yet.";
      }
      const [appKey, account] = app.split("/");
      const [available, integrations] = await Promise.all([executor.tools(), executor.integrations()]);
      const custom = new Map(integrations.map((integration) => [integration.slug, isCustomMcp(integration)]));
      const tools = available.flatMap((t) => {
        const address = parseToolAddress(t.address);
        if (!address || address.app !== appKey || (account && address.account !== account)) return [];
        return canUse(botApps, address.app, address.account) ? [{ t, address }] : [];
      });
      if (!tools.length)
        return `You have no ${app} tools. Kausthubh can connect the account or give you access on the Connections screen.`;
      return tools
        .map(({ t, address }) => {
          const { rule } = accountRule(
            address,
            t.address,
            toolGroup(t.address),
            custom.get(address.integration) ?? true,
          );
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
      const approvalSignal = cards.approvalSignal(botId, signal);
      const bot = log.state().bots[botId]?.bot;
      if (!canUse(bot?.apps ?? [], app, account)) {
        record({ botId, app, tool, outcome: "refused" });
        return `You can't use ${app}/${account}. Kausthubh can give you access on the Connections screen.`;
      }
      const usualGroup = toolGroup(tool, args);
      const needsIntegration =
        usualGroup === "send"
          ? log.state().rules[`${app}:send`] === "never"
          : usualGroup !== "read" || !isPlainRead(tool);
      const integration = needsIntegration
        ? (await executor.integrations().catch(() => [])).find(({ slug }) => slug === address.integration)
        : undefined;
      const { group, rule } = accountRule(
        address,
        tool,
        usualGroup,
        needsIntegration && (!integration || isCustomMcp(integration)),
      );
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
      const gmailSend = group === "send" && app === "gmail" ? gmailSendOf(address.method, args) : null;
      const savedDraft = gmailSend && "draftId" in gmailSend ? gmailSend : null;
      const raw = gmailSend ? await rawOf(address, botId, gmailSend) : null;
      if (savedDraft && !raw) {
        record({ botId, app, tool, outcome: "failed" });
        throw new Error("Chitti couldn't read the Gmail draft, so it wasn't sent.");
      }
      if (rule === "ask") {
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
        const answer = await cards.ask(botId, card, approvalSignal);
        if (answer?.type !== "approve" || approvalSignal.aborted) {
          record({ botId, app, tool, outcome: "declined" });
          return !approvalSignal.aborted && answer ? DECLINED : UNANSWERED;
        }
        outcome = "approved";
      }
      try {
        const callSignal = outcome === "approved" ? approvalSignal : undefined;
        if (callSignal && savedDraft) {
          const latest = await rawOf(address, botId, savedDraft);
          callSignal.throwIfAborted();
          if (latest !== raw) {
            outcome = "refused";
            return CHANGED_DRAFT;
          }
        }
        callSignal?.throwIfAborted();
        let result = await accountCall(
          address,
          botId,
          () => executor.call(address.path, args, callSignal),
          true,
          callSignal,
        );
        while (result.status === "paused") {
          const { executionId, approval } = result;
          if (!executionId) throw new Error("Executor paused without an approval ID.");
          if (!approval) throw new Error("Executor asked for input that this approval card can't collect.");
          const answer = await cards.ask(
            botId,
            { type: "approval", action, title: approval, rows, confirm: "Approve", decline: "Don't" },
            approvalSignal,
          );
          if (answer?.type === "decline") {
            outcome = "declined";
            record({ botId, app, tool, outcome });
            await executor.resume(executionId, "decline", address.integration).catch(() => {});
            throw new Error(DECLINED);
          }
          if (answer?.type !== "approve" || approvalSignal.aborted) throw new Error(UNANSWERED);
          const latest = savedDraft ? await rawOf(address, botId, savedDraft) : raw;
          if (approvalSignal.aborted) throw new Error(UNANSWERED);
          if (latest !== raw) {
            outcome = "refused";
            return CHANGED_DRAFT;
          }
          result = await accountCall(
            address,
            botId,
            () => executor.resume(executionId, "accept", address.integration),
            true,
          );
          outcome = "approved";
        }
        if (result.providerError) {
          const label = `${account} ${CATALOG.find((entry) => entry.key === app)?.name ?? app}`;
          const { code, status } = result.providerError;
          if (code === "oauth_reauth_required" || code === "connection_rejected")
            throw new Error(`${label} needs signing in again.`);
          if (code === "rate_limited" || status === 429) throw new Error(`${label} is receiving too many requests.`);
          throw new Error(`${label} couldn't complete the call.`);
        }
        const text = result.text.length > MAX_RESULT ? `${result.text.slice(0, MAX_RESULT)}\n…(cut)` : result.text;
        if (result.isError) throw new Error(text);
        return text;
      } catch (error) {
        if (approvalSignal.aborted && error === approvalSignal.reason) {
          outcome = "declined";
          record({ botId, app, tool, outcome });
          return UNANSWERED;
        }
        if (outcome !== "declined") outcome = "failed";
        throw error;
      } finally {
        if (outcome !== "declined") record({ botId, app, tool, outcome });
      }
    },
  });

  async function rawOf(address: ToolAddress, botId: string, send: GmailSend): Promise<string | null> {
    if ("raw" in send) return send.raw;
    if (!executor) return null;
    const result = await accountCall(
      address,
      botId,
      () =>
        executor.call(address.path.replace(/drafts\.send$/, "drafts.get"), {
          userId: "me",
          id: send.draftId,
          format: "raw",
        }),
      false,
    ).catch(() => null);
    return result?.status === "completed" && !result.isError
      ? rawOfDraft(result.structuredResult ?? result.text)
      : null;
  }

  async function identityOf(address: ToolAddress): Promise<string> {
    const connections = (await executor?.connections().catch(() => [])) ?? [];
    const found = connections.find((c) => c.integration === address.integration && c.name === address.account);
    return found?.identityLabel ?? `${address.app}/${address.account}`;
  }

  return [list, use];
}
