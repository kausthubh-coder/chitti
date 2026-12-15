import { canUse } from "@chitti/core/access.logic";
import {
  type AccountHealth,
  type ApprovalCard,
  CHAT_ORIGIN,
  type RunOrigin,
  type ToolUse,
} from "@chitti/core/protocol";
import {
  accountApprovalAction,
  GROUP_LABELS,
  isPlainRead,
  ruleFor,
  ruleForOrigin,
  toolGroup,
} from "@chitti/core/rules.logic";
import { z } from "zod";
import { type Cards, UNANSWERED } from "../cards/cards.ts";
import { actionDigest, approvalResult, bindingOf, CHANGED, EXPIRED, runApproved } from "../cards/execution.ts";
import type { EventLog } from "../events/eventLog.ts";
import { defineTool } from "../tools/gateway.ts";
import { appKeyFor, CATALOG, isCustomMcp, parseToolAddress, type ToolAddress } from "./catalog.logic.ts";
import { emailAttachments, emailFromRaw, type GmailSend, gmailSendOf, rawOfDraft } from "./email.logic.ts";
import { ADMIN_INTEGRATION, type CallResult, type Executor } from "./executor.ts";
import { accountProblem, mergeHealth } from "./health.logic.ts";
import { recordHealth } from "./health.ts";

class AccountRevoked extends Error {}

const MAX_RESULT = 12_000;
const DECLINED = "Kausthubh said no. Don't do it.";
const WORKING_REFRESH_MS = 60_000;
const PRIVATE_FIELD =
  /password|passcode|secret|token|api[_-]?key|authorization|cookie|cvv|card[_-]?number|^otp$|^pin$/i;

function approvalPreview(value: unknown): string | undefined {
  const json = JSON.stringify(value, (key, entry) => (PRIVATE_FIELD.test(key) ? "[private]" : entry), 2);
  if (!json || json === "{}") return undefined;
  if (json.length > 11_980) throw new Error("This action has too much to show on an approval card.");
  return ["```json", json, "```"].join("\n");
}

const CHANGED_DRAFT = "The draft changed after Kausthubh saw it, so it wasn't sent. Ask him again with the new draft.";

export function gatewayTools(log: EventLog, cards: Cards, executor: Executor | null, newId: () => string) {
  const inFlight = new Map<string, { digest: string; result: Promise<string> }>();
  const record = (use: Omit<ToolUse, "id" | "at">) =>
    log.append({ type: "tool.used", use: { ...use, id: newId(), at: Date.now() } });

  function accountRule(
    address: ToolAddress,
    tool: string,
    group: ReturnType<typeof toolGroup>,
    custom: boolean,
    origin: RunOrigin,
  ) {
    const state = log.state();
    const action = accountApprovalAction(tool);
    const rule = ruleForOrigin(
      origin,
      ruleFor(state, address.app, group, custom),
      action === "other" && group === "send" ? "send" : action,
    );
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
    run: (dispatchSignal: AbortSignal) => Promise<CallResult>,
    trackSuccess: boolean,
    signal?: AbortSignal,
  ) {
    const access = new AbortController();
    const dispatchSignal = signal ? AbortSignal.any([signal, access.signal]) : access.signal;
    const unsubscribe = log.subscribe((event, _, state) => {
      if (
        (event.type === "bot.deleted" || event.type === "bot.updated") &&
        event.botId === botId &&
        !canUse(state.bots[botId]?.bot.apps ?? [], address.app, address.account)
      )
        access.abort(new AccountRevoked(accessDenied(address)));
    });
    let response: CallResult;
    try {
      response = await run(dispatchSignal);
    } catch (error) {
      if (!access.signal.aborted && (!signal?.aborted || error !== signal.reason))
        markHealth(address, "failing", botId);
      throw error;
    } finally {
      unsubscribe();
    }
    if (!access.signal.aborted && response.status === "completed") {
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
    async run({ app }, { botId, origin = CHAT_ORIGIN }) {
      if (!executor) return "Chitti isn't connected to Executor on this Mac, so no accounts are available.";
      const botApps = () => log.state().bots[botId]?.bot.apps ?? [];
      if (!app) {
        const [integrations, connections] = await Promise.all([executor.integrations(), executor.connections()]);
        const records = log.state().accountHealth;
        const lines = connections
          .filter((c) => integrations.some((i) => i.slug === c.integration))
          .map((c) => {
            const key = appKeyFor(c.integration);
            const name = integrations.find((i) => i.slug === c.integration)?.name ?? key;
            const allowed = canUse(botApps(), key, c.name);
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
        return canUse(botApps(), address.app, address.account) ? [{ t, address }] : [];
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
            origin,
          );
          return `- ${t.address}${rule === "allow" ? "" : rule === "ask" ? " (asks Kausthubh first)" : " (not allowed)"}: ${(t.description ?? "").slice(0, 160)}`;
        })
        .join("\n");
    },
  });

  function accessDenied({ app, account }: ToolAddress) {
    return `You can't use ${app}/${account}. Kausthubh can give you access on the Connections screen.`;
  }

  const use = defineTool({
    name: "use_account",
    description:
      "Call one tool of a connected account, by its full address from account_tools (it names the account, e.g. tools.gmail.org.school.gmail.users.messages.list). Chitti checks Kausthubh's rules: some tools run, some ask him first (you wait), some are never allowed.",
    input: z.object({
      tool: z.string().describe("The tool's full address from account_tools"),
      arguments: z.record(z.string(), z.unknown()).default({}),
      request_id: z
        .string()
        .min(1)
        .max(128)
        .optional()
        .describe(
          "Use a unique ID for each intended action. Reuse it with the same tool and arguments when retrying the same action.",
        ),
      why: z
        .string()
        .max(200)
        .describe("One line for him if this needs his OK, e.g. 'Send the reply to Professor Lee'"),
    }),
    async run({ tool, arguments: args, why, request_id }, { botId, signal, origin = CHAT_ORIGIN }) {
      if (!executor) return "Chitti isn't connected to Executor on this Mac.";
      const address = parseToolAddress(tool);
      if (!address) return `${tool} isn't a tool address. Use a full address from account_tools.`;
      if (address.integration === ADMIN_INTEGRATION) return "Bots can't manage Executor itself.";
      if (!canUse(log.state().bots[botId]?.bot.apps ?? [], address.app, address.account)) {
        record({ botId, app: address.app, tool, outcome: "refused" });
        return accessDenied(address);
      }
      const requestDigest = actionDigest({ tool, args });
      if (!request_id) return callAccount(address, tool, args, why, botId, signal, origin);
      const id = `account-approval-${actionDigest([botId, log.state().bots[botId]?.createdSeq, request_id])}`;
      const running = inFlight.get(id);
      if (running) {
        if (running.digest !== requestDigest) throw new Error(CHANGED);
        return running.result;
      }
      const receipt = log.approvalRun(id);
      if (receipt) {
        if (receipt.request_digest !== requestDigest) throw new Error(CHANGED);
        return approvalResult(receipt);
      }
      const item = log.state().cards[id];
      if (item) {
        const binding = bindingOf(item.card);
        if (!binding || binding.requestDigest !== requestDigest || item.botId !== botId) throw new Error(CHANGED);
        if (binding.expiresAt <= Date.now()) throw new Error(EXPIRED);
        if (item.close?.answer?.type === "decline") return DECLINED;
        return UNANSWERED;
      }
      const result = callAccount(address, tool, args, why, botId, signal, origin, { id, requestDigest });
      inFlight.set(id, { digest: requestDigest, result });
      try {
        return await result;
      } finally {
        inFlight.delete(id);
      }
    },
  });

  async function callAccount(
    address: ToolAddress,
    tool: string,
    args: Record<string, unknown>,
    why: string,
    botId: string,
    signal: AbortSignal,
    origin: RunOrigin,
    request?: { id: string; requestDigest: string },
  ): Promise<string> {
    const { app, account } = address;
    const approvalSignal = cards.approvalSignal(botId, signal);
    const createdSeq = log.state().bots[botId]?.createdSeq;
    const usualGroup = toolGroup(tool, args);
    let outcome: ToolUse["outcome"] = "allowed";
    let recorded = false;
    function recordOutcome(result: ToolUse["outcome"]) {
      record({ botId, app, tool, outcome: result });
      recorded = true;
    }
    function checkAccess(result?: CallResult) {
      const current = log.state().bots[botId];
      if (current?.createdSeq === createdSeq && canUse(current?.bot.apps ?? [], app, account)) return;
      if (result?.status === "completed" && !result.isError && !result.providerError && usualGroup !== "read") {
        recordOutcome(outcome);
        throw new Error(`The action completed, but you no longer have access to ${app}/${account}. Don't repeat it.`);
      }
      recordOutcome("refused");
      throw new Error(accessDenied(address));
    }
    const needsIntegration =
      usualGroup === "send"
        ? log.state().rules[`${app}:send`] === "never"
        : usualGroup !== "read" || !isPlainRead(tool);
    const integration = needsIntegration
      ? (await executor!.integrations().catch(() => [])).find(({ slug }) => slug === address.integration)
      : undefined;
    checkAccess();
    const { group, rule } = accountRule(
      address,
      tool,
      usualGroup,
      needsIntegration && (!integration || isCustomMcp(integration)),
      origin,
    );
    if (rule === "never") {
      recordOutcome("refused");
      return `Kausthubh's rules don't allow "${GROUP_LABELS[group]}" on ${app}. Tell him what you wanted to do instead.`;
    }
    const sensitiveAction = accountApprovalAction(tool);
    const action = sensitiveAction === "other" && group === "send" ? "send" : sensitiveAction;
    const gmailSend = group === "send" && app === "gmail" ? gmailSendOf(address.method, args) : null;
    const savedDraft = gmailSend && "draftId" in gmailSend ? gmailSend : null;
    const mailbox = typeof args.userId === "string" ? args.userId : "me";
    const raw = gmailSend ? await rawOf(address, botId, gmailSend, mailbox, approvalSignal) : null;
    checkAccess();
    if (savedDraft && approvalSignal.aborted) {
      recordOutcome("declined");
      return UNANSWERED;
    }
    if (savedDraft && !raw) {
      recordOutcome("failed");
      throw new Error("Chitti couldn't read the Gmail draft, so it wasn't sent.");
    }
    const identity = rule === "ask" ? await identityOf(address) : null;
    const approvedArgs = savedDraft && raw ? withApprovedDraft(args, raw) : args;
    const digest = (inputs: unknown, accountIdentity: string | null, executionId?: string) =>
      actionDigest({ tool, accountIdentity, inputs, executionId });
    const cardFor = (title: string, confirm: string, sender: string | null): ApprovalCard => {
      const email = raw ? emailFromRaw(raw) : null;
      if (raw && !email) throw new Error("Chitti couldn't show this email for approval. Review and send it in Gmail.");
      const attachments = raw ? emailAttachments(raw) : [];
      const shownAccount = sender ? `${app}/${account} (${sender})` : `${app}/${account}`;
      return email
        ? {
            type: "approval",
            action: "send",
            title: title || `Send "${email.subject}"?`,
            rows: [
              ["Account", shownAccount],
              ...(mailbox !== "me" && mailbox !== sender ? [["Mailbox", mailbox] as [string, string]] : []),
              ...(attachments.length ? [["Attachments", attachments.join(", ")] as [string, string]] : []),
            ],
            about: { kind: "email", email: { ...email, from: email.from ?? sender ?? `${app}/${account}` } },
            confirm: confirm === "Allow" ? "Send" : confirm,
            decline: "Don't",
          }
        : {
            type: "approval",
            action,
            title,
            rows: [
              ["Account", shownAccount],
              ["Tool", address.method],
            ],
            preview: approvalPreview(args),
            confirm,
            decline: "Don't",
          };
    };
    let approvalId: string | undefined;
    if (rule === "ask") {
      checkAccess();
      const { id, answer } = await cards.askApproval(
        botId,
        cardFor(why || `Let ${botId} use ${tool}?`, "Allow", identity),
        digest(approvedArgs, identity),
        approvalSignal,
        request,
      );
      if (answer?.type !== "approve" || approvalSignal.aborted) {
        recordOutcome("declined");
        return !approvalSignal.aborted && answer ? DECLINED : UNANSWERED;
      }
      approvalId = id;
      outcome = "approved";
    }

    async function finish(result: CallResult): Promise<string> {
      checkAccess(result);
      if (result.status === "paused") {
        const { executionId, approval } = result;
        if (!executionId) throw new Error("Executor paused without an approval ID.");
        if (!approval) throw new Error("Executor asked for input that this approval card can't collect.");
        const pausedIdentity = identity ?? (await identityOf(address));
        checkAccess();
        const { id, answer } = await cards.askApproval(
          botId,
          { ...cardFor(approval, "Approve", pausedIdentity), ...(why && why !== approval ? { goal: why } : {}) },
          digest(approvedArgs, pausedIdentity, executionId),
          approvalSignal,
          approvalId ? undefined : request,
        );
        approvalId ??= id;
        if (answer?.type === "decline") {
          recordOutcome("declined");
          await executor!.resume(executionId, "decline", address.integration).catch(() => {});
          throw new Error(DECLINED);
        }
        if (answer?.type !== "approve" || approvalSignal.aborted) throw new Error(UNANSWERED);
        const actual = await recheck(pausedIdentity);
        if (!actual) return CHANGED_DRAFT;
        checkAccess();
        outcome = "approved";
        return runApproved(log, botId, id, digest(actual, pausedIdentity, executionId), async () =>
          finish(
            await accountCall(address, botId, () => executor!.resume(executionId, "accept", address.integration), true),
          ),
        );
      }

      if (result.providerError) {
        const label = `${account} ${CATALOG.find((entry) => entry.key === app)?.name ?? app}`;
        const { code, status } = result.providerError;
        if (code === "oauth_reauth_required" || code === "connection_rejected")
          throw new Error(`${label} needs signing in again.`);
        if (code === "rate_limited" || status === 429) throw new Error(`${label} is receiving too many requests.`);
        throw new Error(`${label} couldn't complete the call.`);
      }
      const text =
        result.text.length > MAX_RESULT
          ? `${result.text.slice(0, MAX_RESULT)}
…(cut)`
          : result.text;
      if (result.isError) throw new Error(text);
      return text;
    }

    async function recheck(shownIdentity: string | null) {
      checkAccess();
      const [actualIdentity, latest] = await Promise.all([
        identityOf(address),
        savedDraft ? rawOf(address, botId, savedDraft, mailbox, approvalSignal) : raw,
      ]);
      approvalSignal.throwIfAborted();
      checkAccess();
      if (
        actualIdentity !== shownIdentity ||
        accountRule(address, tool, usualGroup, needsIntegration && (!integration || isCustomMcp(integration)), origin)
          .rule === "never"
      ) {
        throw new Error(CHANGED);
      }
      if (latest !== raw) {
        outcome = "refused";
        return null;
      }
      return savedDraft && latest ? withApprovedDraft(args, latest) : args;
    }

    try {
      if (!approvalId)
        return await finish(
          await accountCall(
            address,
            botId,
            (dispatch) => executor!.call(address.path, args, dispatch),
            true,
            approvalSignal,
          ),
        );
      const actual = await recheck(identity);
      if (!actual) return CHANGED_DRAFT;
      checkAccess();
      return await runApproved(log, botId, approvalId, digest(actual, identity), async () =>
        finish(
          await accountCall(
            address,
            botId,
            (dispatch) => executor!.call(address.path, actual, dispatch),
            true,
            approvalSignal,
          ),
        ),
      );
    } catch (error) {
      if (approvalSignal.aborted && error === approvalSignal.reason) {
        recordOutcome("declined");
        return UNANSWERED;
      }
      outcome = error instanceof AccountRevoked ? "refused" : "failed";
      throw error;
    } finally {
      if (!recorded) recordOutcome(outcome);
    }
  }

  function withApprovedDraft(args: Record<string, unknown>, raw: string) {
    const field = args.body == null ? "input" : "body";
    const body = args[field] as { message?: object };
    return { ...args, [field]: { ...body, message: { ...body.message, raw } } };
  }

  async function rawOf(
    address: ToolAddress,
    botId: string,
    send: GmailSend,
    mailbox: string,
    signal: AbortSignal,
  ): Promise<string | null> {
    if ("raw" in send) return send.raw;
    if (!executor) return null;
    const result = await accountCall(
      address,
      botId,
      (dispatch) =>
        executor.call(
          address.path.replace(/drafts\.send$/, "drafts.get"),
          {
            userId: mailbox,
            id: send.draftId,
            format: "raw",
          },
          dispatch,
        ),
      false,
      signal,
    ).catch(() => null);
    return result?.status === "completed" && !result.isError
      ? rawOfDraft(result.structuredResult ?? result.text)
      : null;
  }

  async function identityOf(address: ToolAddress): Promise<string | null> {
    const connections = (await executor?.connections().catch(() => [])) ?? [];
    const owner = address.path.split(".")[1];
    const found = connections.find(
      (c) => c.integration === address.integration && c.owner === owner && c.name === address.account,
    );
    return found?.identityLabel ?? null;
  }

  return [list, use];
}
