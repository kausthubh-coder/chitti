import { basename } from "node:path";
import { type ApprovalCard, CHAT_ORIGIN, EmailDraft, type RunOrigin } from "@chitti/core/protocol";
import { z } from "zod";
import { botFile } from "../bots/folders.ts";
import type { Cards } from "../cards/cards.ts";
import { postDecided } from "../cards/ledger.ts";
import type { EventLog } from "../events/eventLog.ts";
import { defineTool } from "../tools/gateway.ts";
import {
  type ApprovalAction,
  type Decision,
  decisionForModel,
  decisionOf,
  grantFor,
  grantSite,
  isWebSite,
} from "./approvals.logic.ts";

export type Shoot = (botId: string, cardId: string, site: string, tabId?: string) => Promise<string | null>;

export type ApprovalRequest = {
  action: ApprovalAction;
  title: string;
  site: string;
  rows: [string, string][];
  goal?: string;
  preview?: string;
  email?: EmailDraft;
  file?: { name: string; size: number };
  tabId?: string;
  answerOnCard?: true;
  confirm?: string;
};

export function createApprovals(deps: {
  log: EventLog;
  cards: Cards;
  newId: () => string;
  botsHome: string;
  shoot?: Shoot;
}) {
  const { log, cards, newId } = deps;

  async function ask(
    botId: string,
    request: ApprovalRequest,
    origin: RunOrigin,
    signal: AbortSignal,
  ): Promise<{ decision: Decision; card: ApprovalCard }> {
    const work = cards.assignment(botId);
    const generation = log.state().bots[botId]?.createdSeq;
    const id = newId();
    const shot = isWebSite(request.site)
      ? await deps.shoot?.(botId, id, request.site, request.tabId).catch(() => null)
      : null;
    signal.throwIfAborted();
    const current = cards.assignment(botId);
    if (
      generation === undefined ||
      generation !== log.state().bots[botId]?.createdSeq ||
      current?.id !== work?.id ||
      current?.revision !== work?.revision
    )
      throw new Error("The assignment changed before the card was shown. Check the new request first.");
    const card: ApprovalCard = {
      type: "approval",
      action: request.action,
      title: request.title,
      site: request.site,
      rows: request.rows,
      origin,
      ...(request.goal ? { goal: request.goal } : {}),
      ...(request.preview ? { preview: request.preview } : {}),
      ...(request.email ? { about: { kind: "email" as const, email: request.email } } : {}),
      ...(request.file ? { file: request.file } : {}),
      ...(shot ? { shot } : {}),
      ...(request.answerOnCard ? { answerOnCard: true as const } : {}),
      confirm: request.confirm ?? "Allow once",
      decline: "Deny",
    };
    const grant = grantFor(log.state().bots[botId]?.grants, request.site, request.action, origin);
    if (grant) {
      postDecided(
        log,
        botId,
        id,
        card,
        { kind: "none" },
        { status: "answered", why: "answer", by: "chitti", via: "chitti", answer: { type: "approve" } },
        {
          kind: "steps",
          id: newId(),
          botId,
          at: Date.now(),
          steps: [{ kind: "you", title: `Allowed by your saved approval: ${request.action} on ${request.site}` }],
          open: false,
        },
      );
      return { decision: "granted", card };
    }
    const answer = await cards.ask(botId, card, cards.approvalSignal(botId, signal), null, id);
    return { decision: decisionOf(answer, log.state().cards[id]?.heldBy), card };
  }

  const confirmAction = defineTool({
    name: "confirm_action",
    description:
      "Ask Kausthubh before you pay, buy, submit, send, post or delete anything, in Chrome, a Mac app or an account. Call it right before the final click, with the page ready. The card shows him what will happen, where, the values that matter and a live picture of the tab. It waits for his answer. If he allows it, do the action yourself, then check the result. If he denies it, don't. If he took over, wait for him to hand the screen back.",
    input: z.object({
      why: z
        .string()
        .trim()
        .min(1)
        .max(200)
        .optional()
        .describe("The task this serves, in one sentence for the card. No secrets."),
      action: z
        .enum(["pay", "submit", "send", "post", "delete", "other"])
        .describe("pay covers buying and booking with a charge; other is any other change he should OK"),
      title: z.string().trim().min(1).max(200).describe("What will happen, as a question: 'Submit your application to Acme?'"),
      site: z
        .string()
        .trim()
        .min(1)
        .max(2048)
        .describe("Where it happens: the page's address (https://jobs.lever.co/acme/...) or the Mac app's bundle ID"),
      tab_id: z.string().min(1).max(100).optional().describe("The Chrome tab to show on the card, if several are open"),
      details: z
        .array(z.object({ label: z.string().trim().min(1).max(80), value: z.string().max(2000) }))
        .max(20)
        .default([])
        .describe("The values he should check, one per row: amount, recipient, job, answers that matter"),
      preview: z
        .string()
        .max(12000)
        .optional()
        .describe("Exactly what goes out, in Markdown, when it's text: the message, the post, the answers"),
      email: EmailDraft.extend({
        from: z.string().max(320).optional(),
        cc: z.array(z.string().max(320)).max(50).default([]),
      })
        .optional()
        .describe("For an email: sender, recipients, subject and body. Leave out preview."),
      file: z
        .string()
        .trim()
        .min(1)
        .max(1024)
        .optional()
        .describe("A file you'll upload or attach, as a path in your folder like files/resume.pdf"),
    }),
    async run({ why, action, title, site, tab_id, details, preview, email, file }, ctx) {
      const where = grantSite(site);
      if (!where) throw new Error("Give the page's http(s) address or the Mac app's bundle ID as site.");
      const attached = file ? await botFile(deps.botsHome, ctx.botId, file) : null;
      const { decision, card } = await ask(
        ctx.botId,
        {
          action,
          title,
          site: where,
          rows: details.map(({ label, value }): [string, string] => [label, value]),
          ...(why ? { goal: why } : {}),
          ...(preview ? { preview } : {}),
          ...(email ? { email: { ...email, from: email.from ?? null } } : {}),
          ...(attached ? { file: { name: basename(attached.path), size: attached.size } } : {}),
          ...(tab_id ? { tabId: tab_id } : {}),
        },
        ctx.origin ?? CHAT_ORIGIN,
        ctx.signal,
      );
      return decisionForModel(decision, card);
    },
  });

  return { ask, tool: confirmAction, file: (botId: string, path: string) => botFile(deps.botsHome, botId, path) };
}

export type Approvals = ReturnType<typeof createApprovals>;
