import { homedir } from "node:os";
import { basename } from "node:path";
import { isWebSite } from "@chitti/core/approval.logic";
import { bookedProblem, bookedRows } from "@chitti/core/bookings.logic";
import { EMAIL_FIELDS } from "@chitti/core/emailEdit.logic";
import {
  type ApprovalCard,
  Booked,
  CHAT_ORIGIN,
  EmailDraft,
  type EmailEdit,
  PaymentFacts,
  type RunOrigin,
  WrittenAnswer,
} from "@chitti/core/protocol";
import { z } from "zod";
import { botFile } from "../bots/folders.ts";
import { allowedFile } from "../bots/scriptAccess.ts";
import { pageOf } from "../bots/workers.logic.ts";
import { APPROVAL_ASKED, askedReply, type Cards, DEFERRED_APPROVAL_MS } from "../cards/cards.ts";
import { actionDigest } from "../cards/execution.ts";
import type { EventLog } from "../events/eventLog.ts";
import { defineTool } from "../tools/gateway.ts";
import { type ApprovalAction, sameSubmission, siteOf, yesFor } from "./approvals.logic.ts";
import { saysAmount } from "./pageTotal.logic.ts";
import type { Permissions } from "./permissions.ts";

export type Shot = { url: string; total: string | null };
export type Shoot = (botId: string, cardId: string, site: string, address: string) => Promise<Shot | null>;

export type ApprovalRequest = {
  action: ApprovalAction;
  title: string;
  site: string;
  rows: [string, string][];
  goal?: string;
  payment?: PaymentFacts;
  booking?: Booked;
  preview?: string;
  email?: EmailDraft;
  editable?: (keyof EmailEdit)[];
  file?: { name: string; size: number };
  written?: WrittenAnswer[];
  address?: string;
  answerOnCard?: true;
  confirm?: string;
};

export function createApprovals(deps: {
  log: EventLog;
  cards: Cards;
  permissions: Permissions;
  newId: () => string;
  botsHome: string;
  shoot?: Shoot;
  claim?: (botId: string, page: string) => string | null;
  takeSendAgain?: (botId: string, page: string) => number | null;
}) {
  const { log, cards, permissions, newId } = deps;

  function sentAgain(botId: string, card: ApprovalCard, page: string, id: string) {
    const yes = yesFor(Object.values(log.state().cards), botId, page, Date.now());
    if (!yes || !sameSubmission(card, yes)) return false;
    const since = deps.takeSendAgain?.(botId, page) ?? null;
    if (since === null) return false;
    return permissions.letThroughAgain(botId, card, yes, id, () => !log.writtenSince(botId, since));
  }

  async function review(
    botId: string,
    request: ApprovalRequest,
    origin: RunOrigin,
    signal: AbortSignal,
    sameWork = () => true,
  ) {
    const generation = log.state().bots[botId]?.createdSeq;
    const id = newId();
    const shot = isWebSite(request.site)
      ? await deps.shoot?.(botId, id, request.site, request.address ?? request.site).catch(() => null)
      : null;
    signal.throwIfAborted();
    if (generation === undefined || generation !== log.state().bots[botId]?.createdSeq || !sameWork())
      throw new Error("The assignment changed before the card was shown. Check the new request first.");
    const { address, email, editable, confirm, ...shown } = request;
    const { payment } = request;
    const pageTotal = payment && shot?.total && !saysAmount([payment.amount], shot.total) ? shot.total : null;
    const page = address ? pageOf(address) : null;
    const card: ApprovalCard = {
      type: "approval",
      ...shown,
      ...(page ? { page } : {}),
      ...(payment && pageTotal ? { payment: { ...payment, pageTotal } } : {}),
      origin,
      ...(email ? { about: { kind: "email" as const, email, ...(editable ? { editable } : {}) } } : {}),
      ...(shot ? { shot: shot.url } : {}),
      confirm: confirm ?? "Allow once",
      decline: "Deny",
    };
    const { shot: _shot, confirm: _confirm, decline: _decline, page: _page, ...content } = card;
    let ruling = await permissions.check(
      { botId, kinds: [request.action], place: { site: request.site }, origin },
      card,
      content,
      signal,
    );
    signal.throwIfAborted();
    if (generation !== log.state().bots[botId]?.createdSeq || !sameWork())
      throw new Error("The assignment changed before the card was shown. Check the new request first.");
    if (ruling.says === "does" && request.written?.length) {
      if (!ruling.request) return { id, card, ...ruling, says: "unseen" as const, before: false };
      ruling = { says: "asks", again: ruling.again };
    }
    if (ruling.says === "does" && !permissions.letThrough(botId, card, ruling, id))
      ruling = { says: "asks", again: ruling.again };
    if (ruling.says === "asks" && page && sentAgain(botId, card, page, id))
      return { id, card, ...ruling, says: "does" as const, before: true };
    return { id, card, ...ruling, before: false };
  }

  async function ask(botId: string, request: ApprovalRequest, origin: RunOrigin, signal: AbortSignal) {
    const { id, card, says } = await review(botId, request, origin, signal);
    if (says !== "asks") return says === "does";
    const answer = await cards.ask(botId, card, cards.approvalSignal(botId, signal), null, id);
    return answer ? answer.type === "approve" : null;
  }

  const confirmAction = defineTool({
    name: "confirm_action",
    loaded: true,
    description:
      "Ask Kausthubh before you pay, buy, submit, send, post or delete anything in Chrome or a Mac app. Account, phone and T3 tools ask him themselves. Call it right before the final click, with the page ready, even when he asked for it himself: a rule or his own request can let it go ahead without a card. Otherwise the card shows him what will happen and a live picture of the tab. Returns right away; his answer arrives as a new message. Once it is allowed, do that one action yourself on the same tab, then check the result. When he asked for this send, post or submission himself, use his words and add nothing but a greeting and his name: an extra date, offer, question or reason means he gets a card. After 'send it' to a draft you showed him, send exactly that draft, with the same From, recipients and subject, changing only what he asked. List everything that goes out, also what he didn't mention.",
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
      title: z
        .string()
        .trim()
        .min(1)
        .max(120, "Keep the title under 120 characters. Put the long text in preview.")
        .describe(
          "What will happen, as one short question: 'Submit your application to Acme?'. Long text goes in preview",
        ),
      site: z
        .string()
        .trim()
        .min(1)
        .max(2048)
        .describe(
          "Where it happens: the open page's full address (https://jobs.lever.co/acme/...), so the card shows that tab, or the Mac app's bundle ID",
        ),
      details: z
        .array(z.object({ label: z.string().trim().min(1).max(80), value: z.string().max(2000) }))
        .max(20)
        .default([])
        .describe(
          "The values he should check, one per row: recipient, job, answers that matter. Leave out the file and anything in payment, email or preview",
        ),
      payment: PaymentFacts.omit({ pageTotal: true })
        .optional()
        .describe(
          "Required for pay: amount is the exact total he'll be charged, with its currency ('$12.20'); card is the card's name and last four digits ('Visa ending 4242'), or how it's paid",
        ),
      booking: z.looseObject({}).optional().describe("A booking or flight block from show_card.md"),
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
      written: z
        .array(WrittenAnswer)
        .max(20)
        .optional()
        .describe(
          "Every open-ended answer you wrote for him that he hasn't seen: the form's question and your full text, word for word. The card marks them as yours and he can change them. Leave out answers he gave or already changed",
        ),
      file: z
        .string()
        .trim()
        .min(1)
        .max(1024)
        .optional()
        .describe("A file you upload or attach, as the path you gave attach_file, like files/resume.pdf"),
    }),
    async run({ why, action, title, site, details, payment, booking: block, preview, email, written, file }, ctx) {
      if (action === "pay" && !payment)
        throw new Error("Give payment with the exact amount and the card, so he can check them before he pays.");
      const read = Booked.optional().safeParse(block);
      if (!read.success) throw new Error(`Fix booking. ${z.prettifyError(read.error)}`);
      const booking = read.data;
      const wrong = booking ? bookedProblem(booking) : null;
      if (wrong) throw new Error(wrong);
      const where = siteOf(site);
      if (!where) throw new Error("Give the page's http(s) address or the Mac app's bundle ID as site.");
      const page = pageOf(site);
      const owner = page && deps.claim?.(ctx.botId, page);
      if (owner)
        return `${owner} is already on this form. No card was shown. Leave it to them and report what you have.`;
      const work = cards.assignment(ctx.botId);
      const attached = file
        ? await allowedFile(deps.botsHome, log.state().bots[ctx.botId]!.bot, file, homedir())
        : null;
      const { id, card, says, rule, request, before } = await review(
        ctx.botId,
        {
          action,
          title,
          site: where,
          rows: [
            ...(booking ? bookedRows(booking) : []),
            ...details.map(({ label, value }): [string, string] => [label, value]),
          ],
          ...(booking ? { booking } : {}),
          ...(why ? { goal: why } : {}),
          ...(action === "pay" && payment ? { payment } : {}),
          ...(preview ? { preview } : {}),
          ...(email ? { email: { ...email, from: email.from ?? null }, editable: [...EMAIL_FIELDS] } : {}),
          ...(written?.length ? { written } : {}),
          ...(attached ? { file: { name: basename(attached.path), size: attached.size } } : {}),
          address: site,
        },
        ctx.origin ?? CHAT_ORIGIN,
        ctx.signal,
        () => {
          const current = cards.assignment(ctx.botId);
          return current?.id === work?.id && current?.revision === work?.revision;
        },
      );
      if (says === "never") return permissions.refusal(rule, `do this on ${where}`);
      if (says === "unseen")
        return `Not yet: his rule lets this go without a card, so he wouldn't see what you wrote for ${(written ?? []).map(({ question }) => `"${question}"`).join(", ")}. Ask him with ask_question first, with your text in body and an option like 'Send it as written'. Then call this again without written, using his answer.`;
      if (before)
        return "He already allowed this same submission, and the page wants it sent again. Do it now yourself, once, with nothing changed. Then check the result on screen.";
      if (says === "does")
        return `${request ? "He asked for exactly this, so no card is needed." : "His rule allows this."} Do it now yourself, once, just as you described it. Then check the result on screen.`;
      cards.show(
        ctx.botId,
        {
          ...card,
          execution: { digest: actionDigest(card), expiresAt: Date.now() + DEFERRED_APPROVAL_MS },
        },
        undefined,
        id,
      );
      return askedReply(APPROVAL_ASKED);
    },
  });

  return { ask, tool: confirmAction, file: (botId: string, path: string) => botFile(deps.botsHome, botId, path) };
}

export type Approvals = ReturnType<typeof createApprovals>;
