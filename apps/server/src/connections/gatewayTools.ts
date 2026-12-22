import { canUse } from "@chitti/core/access.logic";
import {
  type AccountHealth,
  type ApprovalCard,
  CHAT_ORIGIN,
  type RunOrigin,
  type ToolUse,
} from "@chitti/core/protocol";
import { accountApprovalAction, GROUP_LABELS, ruleFor, ruleForOrigin, toolGroup } from "@chitti/core/rules.logic";
import { z } from "zod";
import { type Cards, DEFERRED_APPROVAL_MS, UNANSWERED } from "../cards/cards.ts";
import { actionDigest, approvalResult, bindingOf, CHANGED, EXPIRED, runApproved } from "../cards/execution.ts";
import type { EventLog } from "../events/eventLog.ts";
import { defineTool } from "../tools/gateway.ts";
import { requestAccountAccess } from "./accountAccess.ts";
import { type Accounts, type CallResult, type Connection, callerMistake } from "./accounts.ts";
import { appKeyFor, botConnections, CATALOG, parseToolAddress, type ToolAddress } from "./catalog.logic.ts";
import { emailAttachments, emailFromRaw, gmailSendOf, rawOfDraft } from "./email.logic.ts";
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

type KeptRequest = {
  tool: string;
  args: Record<string, unknown>;
  connected: Pick<Connection, "id" | "identityLabel">;
};

const waitingFor = (requestId: string) =>
  `Approval card shown. It stays open for 24 hours. His answer arrives as a new message. If he allows it, call use_account with the same tool and request_id "${requestId}", and leave out arguments: Chitti kept the exact ones. Continue independent work. If only waiting, reply exactly [quiet].`;

const CHANGED_DRAFT = "The draft changed after Kausthubh saw it, so it wasn't sent. Ask him again with the new draft.";

export function gatewayTools(log: EventLog, cards: Cards, accounts: Accounts | null, newId: () => string) {
  const inFlight = new Map<string, { digest: string; result: Promise<string> }>();
  const record = (use: Omit<ToolUse, "id" | "at">) =>
    log.append({ type: "tool.used", use: { ...use, id: newId(), at: Date.now() } });

  log.subscribe((event) => {
    if (event.type === "bot.deleted") log.dropRequestsOf(event.botId);
    if (event.type !== "card.closed" || event.close.answer?.type === "approve") return;
    const request = bindingOf(log.state().cards[event.itemId]?.card)?.request;
    const address = request && parseToolAddress(request.tool);
    if (!address) return;
    log.dropRequest(event.itemId);
    if (event.close.status !== "superseded")
      record({ botId: event.botId, app: address.app, tool: request.tool, outcome: "declined" });
  });

  function accountRule(address: ToolAddress, tool: string, group: ReturnType<typeof toolGroup>, origin: RunOrigin) {
    const state = log.state();
    if (group === "send" && toolGroup(tool) === "delete" && ruleFor(state, address.app, "delete") === "never")
      return { group: "delete" as const, rule: "never" as const };
    const action = accountApprovalAction(tool);
    const rule = ruleForOrigin(
      origin,
      ruleFor(state, address.app, group),
      action === "other" && group === "send" ? "send" : action,
    );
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
      if (
        !access.signal.aborted &&
        (!signal?.aborted || error !== signal.reason) &&
        !(error instanceof Error && (error.message === CHANGED || error.message === EXPIRED))
      )
        markHealth(address, "failing", botId);
      throw error;
    } finally {
      unsubscribe();
    }
    if (!access.signal.aborted) {
      if (response.providerError) {
        const { code, status } = response.providerError;
        if (callerMistake(status)) return response;
        markHealth(
          address,
          code === "oauth_reauth_required" || code === "connection_rejected" ? "signin" : "failing",
          botId,
        );
      } else if (response.isError) markHealth(address, "failing", botId);
      else if (trackSuccess) markHealth(address, "working", botId);
    }
    return response;
  }

  const list = defineTool({
    name: "account_tools",
    description:
      "List connected accounts and which ones you can use. A manager can request one named account with request_account_access. To find tools for an app or account, describe what you want to do. Pass a full tool address as schema to get its input schema.",
    input: z.object({
      app: z.string().optional().describe("An app such as gmail or an account such as gmail/school"),
      what: z.string().trim().min(1).max(600).optional(),
      schema: z.string().optional().describe("A tool address such as gmail/school/GMAIL_FETCH_EMAILS"),
    }),
    async run({ app, what, schema }, { botId, signal, origin = CHAT_ORIGIN }) {
      if (!accounts) return "Chitti isn't connected to Composio on this Mac.";
      const owner = log.state().bots[botId]?.createdSeq;
      const grants = () => {
        const current = log.state().bots[botId];
        return current && current.createdSeq === owner ? current.bot.apps : [];
      };
      const granted = (key: string, name: string) => canUse(grants(), key, name);
      if (schema) {
        const address = parseToolAddress(schema);
        if (!address) return "Use an allowed tool address from account_tools.";
        if (!granted(address.app, address.account)) return accessDenied(address);
        const result = await accounts.schema(address.integration, address.method).catch(() => null);
        if (!granted(address.app, address.account)) return accessDenied(address);
        return result
          ? JSON.stringify({ description: result.description, input_schema: result.schema })
          : "Composio couldn't load that tool. Check its full address with account_tools.";
      }
      const [appKey, account, ...extra] = app?.split("/") ?? [];
      const catalog = CATALOG.find((item) => item.key === appKey);
      if (app && (!catalog || extra.length || account === "")) return "Use an app or account from account_tools.";
      const listed = await accounts.connections(catalog?.toolkit, signal).catch(() => null);
      if (!listed) return "Chitti couldn't list accounts. Try account_tools again later.";
      const connections = botConnections(listed, grants()).filter(
        (entry) => (!catalog || entry.integration === catalog.toolkit) && (!account || entry.name === account),
      );
      const available = connections.filter((entry) => granted(appKeyFor(entry.integration), entry.name));
      if (!catalog || !available.length) {
        const records = log.state().accountHealth;
        const lines = connections
          .map((connection) => {
            const key = appKeyFor(connection.integration);
            const name = CATALOG.find((item) => item.key === key)?.name ?? key;
            const allowed = granted(key, connection.name);
            const { health } = mergeHealth(name, connection.lastHealth, records[`${key}/${connection.name}`]);
            const path = `${key}/${connection.name}`;
            const label = `- ${path}: ${name}${connection.identityLabel ? `, ${connection.identityLabel}` : ""}`;
            if (health === "signin")
              return `${label} (needs sign-in. The manager can start a reconnect with manage_chitti.)`;
            if (health === "failing") return `${label} (failing. Check account_tools again later.)`;
            return allowed ? label : `${label} (access required. ${accessHint(path)})`;
          })
          .sort();
        return lines.length
          ? lines.join("\n")
          : "No matching accounts. Check account_tools without filters. A manager can start a new sign-in with manage_chitti.";
      }
      const tools = await accounts.tools(catalog.toolkit, what).catch(() => null);
      if (!tools) return "Composio couldn't load the tools. Try account_tools again later.";
      if (account && !granted(catalog.key, account)) return accessDenied({ app: catalog.key, account });
      const lines = available.flatMap((entry) =>
        tools.flatMap((tool) => {
          const path = `${catalog.key}/${entry.name}/${tool.slug}`;
          const address = parseToolAddress(path);
          if (!address || !granted(address.app, address.account)) return [];
          const { rule } = accountRule(address, path, toolGroup(path), origin);
          const label = rule === "allow" ? "" : rule === "ask" ? " (asks Kausthubh first)" : " (not allowed)";
          return `- ${path}${label}: ${tool.description.slice(0, 160)}`;
        }),
      );
      return lines.length ? lines.join("\n") : `No matching tools for ${app}. Try describing a different action.`;
    },
  });

  function accessHint(path: string) {
    return `The manager can call request_account_access with account="${path}" and a short reason in why.`;
  }

  function accessDenied({ app, account }: Pick<ToolAddress, "app" | "account">) {
    return `You can't use ${app}/${account}. Check that account_tools lists it first. ${accessHint(`${app}/${account}`)} Don't repeat a declined request.`;
  }

  const use = defineTool({
    name: "use_account",
    description:
      "Call one tool of a connected account, by its full address from account_tools (it names the account, e.g. gmail/school/GMAIL_FETCH_EMAILS). Chitti checks Kausthubh's rules: some tools run, some show him a card first, some are never allowed. After a card, his answer arrives as a new message, and a second call with the same request_id does the action.",
    input: z.object({
      tool: z.string().describe("The tool's full address from account_tools"),
      arguments: z
        .record(z.string(), z.unknown())
        .optional()
        .describe("What the tool needs. Leave out when you do an action he allowed on a card."),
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
    async run({ tool, arguments: sent, why, request_id }, { botId, signal, origin = CHAT_ORIGIN }) {
      const args = sent ?? {};
      if (!accounts) return "Chitti isn't connected to Composio on this Mac.";
      const address = parseToolAddress(tool);
      if (!address) return `${tool} isn't a tool address. Use a full address from account_tools.`;
      if (!canUse(log.state().bots[botId]?.bot.apps ?? [], address.app, address.account)) {
        record({ botId, app: address.app, tool, outcome: "refused" });
        const { group, rule } = accountRule(address, tool, toolGroup(tool, args), origin);
        if (rule === "never")
          return `Kausthubh's rules don't allow "${GROUP_LABELS[group]}" on ${address.app}. Don't request account access for this action.`;
        return accessDenied(address);
      }
      const requestId = request_id ?? newId();
      const id = `account-approval-${actionDigest([botId, log.state().bots[botId]?.createdSeq, requestId])}`;
      const item = log.state().cards[id];
      const binding = item?.botId === botId ? bindingOf(item.card) : undefined;
      const requestDigest =
        !sent && binding?.request?.tool === tool ? binding.requestDigest! : actionDigest({ tool, args });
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
      if (item && binding?.requestDigest !== requestDigest) throw new Error(CHANGED);
      if (item && binding!.expiresAt <= Date.now()) throw new Error(EXPIRED);
      const asked = item ?? waitingTwin(botId, requestDigest);
      const { request } = bindingOf(asked?.card) ?? {};
      if (asked && !request) return UNANSWERED;
      if (asked?.status === "open" && request) return waitingFor(request.id);
      if (asked?.close?.answer?.type === "decline") return DECLINED;
      if (asked && asked.close?.answer?.type !== "approve") return UNANSWERED;
      const result = asked
        ? runKept(address, asked.id, botId, signal, origin)
        : callAccount(address, tool, args, why, botId, signal, origin, { id, requestId, requestDigest });
      const key = asked?.id ?? id;
      inFlight.set(key, { digest: requestDigest, result });
      try {
        return await result;
      } finally {
        inFlight.delete(key);
      }
    },
  });

  function waitingTwin(botId: string, requestDigest: string) {
    return Object.values(log.state().cards).find((card) => {
      const binding = bindingOf(card.card);
      return (
        card.botId === botId &&
        binding?.request &&
        binding.requestDigest === requestDigest &&
        binding.expiresAt > Date.now() &&
        (card.status === "open" || card.close?.answer?.type === "approve") &&
        !inFlight.has(card.id) &&
        !log.approvalRun(card.id)
      );
    });
  }

  async function runKept(
    address: ToolAddress,
    id: string,
    botId: string,
    signal: AbortSignal,
    origin: RunOrigin,
  ): Promise<string> {
    const binding = bindingOf(log.state().cards[id]?.card);
    const body = log.keptRequest(id);
    if (!binding || binding.expiresAt <= Date.now() || !body) throw new Error(EXPIRED);
    const { tool, args, connected } = JSON.parse(body) as KeptRequest;
    return callAccount(address, tool, args, "", botId, signal, origin, { id, connected });
  }

  async function callAccount(
    address: ToolAddress,
    tool: string,
    args: Record<string, unknown>,
    why: string,
    botId: string,
    signal: AbortSignal,
    origin: RunOrigin,
    request:
      | { id: string; requestId: string; requestDigest: string }
      | { id: string; connected: KeptRequest["connected"] },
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
      if (result && !result.isError && !result.providerError && usualGroup !== "read") {
        recordOutcome(outcome);
        throw new Error(`The action completed, but you no longer have access to ${app}/${account}. Don't repeat it.`);
      }
      recordOutcome("refused");
      throw new Error(accessDenied(address));
    }
    checkAccess();
    const { group, rule } = accountRule(address, tool, usualGroup, origin);
    if (rule === "never") {
      recordOutcome("refused");
      return `Kausthubh's rules don't allow "${GROUP_LABELS[group]}" on ${app}. Tell him what you wanted to do instead.`;
    }
    const sensitiveAction = accountApprovalAction(tool);
    const action = sensitiveAction === "other" && group === "send" ? "send" : sensitiveAction;
    const gmailSend = group === "send" && app === "gmail" ? gmailSendOf(address.method, args) : null;
    const savedDraft = gmailSend && "draftId" in gmailSend ? gmailSend : null;
    const mailbox = typeof args.user_id === "string" ? args.user_id : "me";
    const approved = "connected" in request;
    const connected = approved ? request.connected : rule === "ask" ? await connectedAccount(address) : null;
    if (approvalSignal.aborted) {
      recordOutcome("declined");
      return UNANSWERED;
    }
    checkAccess();
    const identity = connected?.identityLabel ?? null;
    const raw = savedDraft ? await rawOf(address, botId, savedDraft.draftId, mailbox, connected, approvalSignal) : null;
    checkAccess();
    if (savedDraft && approvalSignal.aborted) {
      recordOutcome("declined");
      return UNANSWERED;
    }
    if (savedDraft && !raw) {
      recordOutcome("failed");
      throw new Error("Chitti couldn't read the Gmail draft, so it wasn't sent.");
    }
    const digest = (draft: string | null) => actionDigest({ tool, connection: connected?.id, identity, args, draft });
    const cardFor = (title: string, confirm: string, sender: string | null): ApprovalCard => {
      const email = raw ? emailFromRaw(raw) : gmailSend && "email" in gmailSend ? gmailSend.email : null;
      if (gmailSend && !email)
        throw new Error("Chitti couldn't show this email for approval. Review and send it in Gmail.");
      const attachments = raw
        ? emailAttachments(raw)
        : gmailSend && "attachments" in gmailSend
          ? gmailSend.attachments
          : [];
      const shownAccount = sender ? `${app}/${account} (${sender})` : `${app}/${account}`;
      return email
        ? {
            type: "approval",
            action: "send",
            title: title || `Send "${email.subject}"?`,
            rows: [
              ["Account", shownAccount],
              ...(mailbox !== "me" && mailbox !== sender ? [["Mailbox", mailbox] as [string, string]] : []),
              ...(gmailSend && "reference" in gmailSend && gmailSend.reference ? [gmailSend.reference] : []),
              ...(!savedDraft && args.include_signature !== false
                ? [["Signature", "Gmail may append the account signature"] as [string, string]]
                : []),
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
    if (connected && !approved) {
      const { id, requestId, requestDigest } = request;
      const expiresAt = Date.now() + DEFERRED_APPROVAL_MS;
      const card = cardFor(why || `Let ${botId} use ${tool}?`, "Allow", identity);
      const kept: KeptRequest = { tool, args, connected: { id: connected.id, identityLabel: identity } };
      log.keepRequest(botId, id, JSON.stringify(kept), expiresAt);
      cards.show(
        botId,
        { ...card, execution: { digest: digest(raw), expiresAt, requestDigest, request: { tool, id: requestId } } },
        undefined,
        id,
      );
      return waitingFor(requestId);
    }
    const approvalId = approved ? request.id : undefined;
    if (approvalId) outcome = "approved";

    async function finish(result: CallResult): Promise<string> {
      checkAccess(result);
      if (result.providerError) {
        const label = `${account} ${CATALOG.find((entry) => entry.key === app)?.name ?? app}`;
        const { code, status } = result.providerError;
        if (code === "oauth_reauth_required" || code === "connection_rejected")
          throw new Error(`${label} needs signing in again.`);
        if (code === "rate_limited" || status === 429) throw new Error(`${label} is receiving too many requests.`);
        if (callerMistake(status)) throw new Error(result.text);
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

    function checkAccount(actual: Connection) {
      approvalSignal.throwIfAborted();
      checkAccess();
      if (approvalId) {
        const approval = log.state().cards[approvalId];
        const binding = bindingOf(approval?.card);
        if (!binding || !approval?.closedSeq || log.writtenSince(botId, approval.closedSeq)) throw new Error(CHANGED);
        if (binding.expiresAt <= Date.now()) throw new Error(EXPIRED);
      }
      const current = accountRule(address, tool, usualGroup, origin).rule;
      if (
        current === "never" ||
        (!approvalId && current !== "allow") ||
        (connected && (actual.id !== connected.id || actual.identityLabel !== identity))
      )
        throw new Error(CHANGED);
    }

    try {
      if (!approvalId)
        return await finish(
          await accountCall(
            address,
            botId,
            (dispatch) => accounts!.call(address.path, args, dispatch, checkAccount),
            true,
            approvalSignal,
          ),
        );
      if (savedDraft && bindingOf(log.state().cards[approvalId]?.card)?.digest !== digest(raw)) {
        outcome = "refused";
        return CHANGED_DRAFT;
      }
      return await runApproved(log, botId, approvalId, digest(raw), async () =>
        finish(
          await accountCall(
            address,
            botId,
            (dispatch) => accounts!.call(address.path, args, dispatch, checkAccount),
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
      if (approvalId && log.approvalRun(approvalId)) log.dropRequest(approvalId);
      if (!recorded) recordOutcome(outcome);
    }
  }

  async function rawOf(
    address: ToolAddress,
    botId: string,
    draftId: string,
    mailbox: string,
    connected: Pick<Connection, "id"> | null,
    signal: AbortSignal,
  ) {
    const result = await accountCall(
      address,
      botId,
      (dispatch) =>
        accounts!.call(
          `${address.app}/${address.account}/GMAIL_GET_DRAFT`,
          { user_id: mailbox, draft_id: draftId, format: "raw" },
          dispatch,
          (account) => {
            if (connected && account.id !== connected.id) throw new Error(CHANGED);
          },
        ),
      false,
      signal,
    ).catch(() => null);
    return result && !result.isError ? rawOfDraft(result.structuredResult ?? result.text) : null;
  }

  async function connectedAccount(address: ToolAddress) {
    const found = (await accounts!.connections(address.integration)).filter(
      (entry) => entry.name === address.account && entry.lastHealth.status === "active",
    );
    if (found.length !== 1)
      throw new Error(`Chitti couldn't select an active ${address.app}/${address.account} account.`);
    return found[0]!;
  }

  return [list, use, requestAccountAccess(log, cards, accounts, newId)];
}
