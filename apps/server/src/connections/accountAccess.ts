import { canUse } from "@chitti/core/access.logic";
import { botName } from "@chitti/core/bots.logic";
import { appName } from "@chitti/core/brands";
import type { BotState } from "@chitti/core/protocol";
import { saysFor } from "@chitti/core/rules.logic";
import { z } from "zod";
import { type Cards, UNANSWERED } from "../cards/cards.ts";
import { actionDigest, bindingOf } from "../cards/execution.ts";
import { closeCard } from "../cards/ledger.ts";
import { decide } from "../commands/commands.logic.ts";
import type { EventLog } from "../events/eventLog.ts";
import { defineTool, type ToolContext } from "../tools/gateway.ts";
import type { Accounts } from "./accounts.ts";
import { ACCOUNT_ALIAS, toolkitFor } from "./apps.logic.ts";
import { mergeHealth } from "./health.logic.ts";
import { watchAccountEdits } from "./view.ts";

const TOOL = "request_account_access";
const STALE =
  "The bot, account or rules changed. No access was granted. Check account_tools and wait for Kausthubh before requesting again.";
const DECLINED = "Kausthubh declined access. Don't ask again unless he requests it.";
const PRIVATE =
  /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]|\b(?:password|passcode|otp|secret|token|bearer|authorization|api[ _-]?key|\d{6}|\d{13,19})\b|\b(?:sk-|gh[pousr]_|github_pat_|eyJ)[\w.-]{12,}/iu;

export function requestAccountAccess(log: EventLog, cards: Cards, accounts: Accounts | null, newId: () => string) {
  const pending = new Map<string, Promise<string>>();

  async function request(
    provider: Accounts,
    owner: BotState,
    app: { key: string; name: string; toolkit: string },
    alias: string,
    why: string,
    requestDigest: string,
    ctx: ToolContext,
  ) {
    const bot = owner.bot;
    const botId = bot.id;
    const account = `${app.key}/${alias}`;
    const stale = new AbortController();
    const stopWatching = watchAccountEdits(log, app, alias, stale);
    const approvalSignal = AbortSignal.any([cards.approvalSignal(botId, ctx.signal), stale.signal]);
    const cardId = ctx.approval ?? newId();
    let shown = false;
    const rulesText = () => {
      const says = (kind: "read" | "edit" | "delete") =>
        ({ does: "allowed", asks: "asks first", never: "never" })[saysFor(log.state(), app.key, kind, botId, alias)];
      return `Read and search: ${says("read")}. Draft and edit: ${says("edit")}. Delete: ${says("delete")}.`;
    };
    const rulesBefore = rulesText();
    const closed = () => (stale.signal.aborted ? STALE : UNANSWERED);
    const stop = () => {
      unsubscribe();
      stopWatching();
    };
    stale.signal.addEventListener("abort", () => {
      if (shown) closeCard(log, cardId, { status: "withdrawn", why: "cut-off", by: "chitti", via: "chitti" });
    });
    const unsubscribe = log.subscribe((event) => {
      if (event.type === "bot.deleted" || (event.type === "card.closed" && event.itemId === cardId)) {
        if (shown && event.botId === botId) stop();
      } else if (
        (event.type === "account.removed" && event.app === app.key && event.account === alias) ||
        (event.type === "bot.updated" && event.botId === botId) ||
        ((event.type === "rule.saved" || event.type === "rule.removed") && rulesText() !== rulesBefore)
      )
        stale.abort();
    });
    async function review() {
      const listed = await provider.connections([app.toolkit], approvalSignal).catch(() => null);
      if (!listed) return "Chitti couldn't check the connection. Try account_tools later.";
      const state = log.state();
      const current = state.bots[botId];
      if (current?.createdSeq !== owner.createdSeq || current?.bot !== bot) return STALE;
      const matches = listed.filter((entry) => entry.integration === app.toolkit && entry.name === alias);
      const [entry] = matches;
      if (!entry || entry.id === alias || !entry.id || matches.length !== 1)
        return "Choose one existing, uniquely named account from account_tools. Never request an app or a connection ID.";
      const { health } = mergeHealth(app.name, entry.lastHealth, state.accountHealth[account]);
      if (health === "signin")
        return `${account} needs sign-in first. Call connect_app with reconnect="${account}". Ask for access once account_tools shows it working.`;
      if (health !== "working" || entry.lastHealth.status !== "active")
        return `${account} is failing right now, so he can't give access yet. This isn't a sign-in problem. Check account_tools later.`;
      const identity = entry.identityLabel;
      if (!identity?.trim() || PRIVATE.test(identity))
        return "Chitti couldn't verify this account's identity for review. No access was granted.";
      const rules = rulesText();
      return {
        identity,
        rules,
        digest: actionDigest({
          tool: TOOL,
          bot,
          createdSeq: current.createdSeq,
          account,
          id: entry.id,
          identity,
          rules,
          why,
        }),
      };
    }

    try {
      if (approvalSignal.aborted) return closed();
      const before = await review();
      if (approvalSignal.aborted) return closed();
      if (typeof before === "string") return ctx.approval ? STALE : before;
      const approvedAt = log.state().cards[cardId]?.closedSeq;
      if (approvedAt && log.writtenSince(botId, approvedAt)) return STALE;
      const waiting = cards.askApproval(
        ctx,
        botId,
        {
          type: "approval",
          action: "other",
          title: `Give ${botName(bot)} access to ${app.name}?`,
          goal: why,
          reviewInChat: true,
          answerOnCard: true,
          rows: [
            ["Account", account],
            ["Signed in as", before.identity],
            [
              "Lasts",
              "For this and later tasks, until you take it away. Only this account, also if you connect it again under this name.",
            ],
            ["What it can do", before.rules],
            [
              "Still asks you",
              "Before every payment. Before sending too, unless you asked for it yourself or a rule allows it.",
            ],
          ],
          confirm: "Grant access",
          decline: "Don't grant",
        },
        before.digest,
        { id: cardId, requestDigest, changed: STALE },
      );
      if (waiting) {
        shown = true;
        return waiting;
      }
      const result = log.commit(newId(), (state) => {
        const current = state.bots[botId];
        if (approvalSignal.aborted || current?.bot !== bot) throw new Error(STALE);
        const apps = [...current.bot.apps, account];
        return decide(state, { type: "bot.update", botId, patch: { apps } }, Date.now(), newId);
      });
      if (!result.ok) return result.error;
      return `Access granted to ${account}. Call account_tools with app="${account}", then retry the task. Chitti still checks each send, payment and submission.`;
    } finally {
      if (!shown) stop();
    }
  }

  return defineTool({
    name: TOOL,
    managerOnly: true,
    description:
      "Ask Kausthubh in chat to give this bot ongoing access to one named connected account. His answer comes back as a new message. This never approves a send, payment or submission. Do not repeat a declined request.",
    input: z.strictObject({
      account: z.string().describe("Exact app/alias from account_tools, e.g. gmail/school"),
      why: z
        .string()
        .trim()
        .min(1)
        .max(200)
        .refine((text) => !PRIVATE.test(text), "Give a single line without credentials or codes.")
        .describe("Why this bot needs this account for Kausthubh's task"),
    }),
    async run({ account, why }, ctx) {
      const { botId, signal } = ctx;
      if (!accounts) return "Chitti isn't connected to Composio on this Mac.";
      const [key = "", alias, ...extra] = account.split("/");
      const toolkit = toolkitFor(key);
      if (!toolkit || !alias || !ACCOUNT_ALIAS.test(alias) || extra.length)
        return "Choose one app/alias from account_tools, such as gmail/school.";
      const app = { key, name: appName(key), toolkit };
      const owner = log.state().bots[botId];
      if (!owner || owner.bot.id !== botId || signal.aborted) return UNANSWERED;
      if (canUse(owner.bot.apps, app.key, alias))
        return `You already have access. Call account_tools with app="${account}".`;
      const requestDigest = actionDigest([TOOL, botId, owner.createdSeq, account]);
      const running = pending.get(requestDigest);
      if (running) return running;
      const previous = Object.values(log.state().cards).findLast(
        (item) => item.botId === botId && bindingOf(item.card)?.requestDigest === requestDigest,
      );
      if (!ctx.approval && previous && (!previous.closedSeq || !log.writtenSince(botId, previous.closedSeq)))
        return previous.close?.answer?.type === "decline"
          ? DECLINED
          : "Access was already requested. Wait for Kausthubh to ask again.";
      const result = request(accounts, owner, app, alias, why, requestDigest, ctx);
      pending.set(requestDigest, result);
      try {
        return await result;
      } finally {
        pending.delete(requestDigest);
      }
    },
  });
}
