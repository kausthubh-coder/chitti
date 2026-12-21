import { toolFor } from "@chitti/core/cards.logic";
import { cardProblem, hasFields } from "@chitti/core/dynamicCard.logic";
import {
  type ApprovalBinding,
  type ApprovalCard,
  type Card,
  type CardAnswer,
  type CardWaiter,
  DynamicCard,
  ScreenApproval,
} from "@chitti/core/protocol";
import { formsUnasked, screenAccessOf } from "@chitti/core/screenAccess.logic";
import { z } from "zod";
import type { EventLog } from "../events/eventLog.ts";
import { defineTool } from "../tools/gateway.ts";
import { toolRun } from "../tools/runContext.ts";
import { answerForModel } from "./answers.logic.ts";
import { actionDigest, approvalOrigin } from "./execution.ts";
import { closeCard, postCard, postDecided } from "./ledger.ts";

export const CARD_WAIT_MS = 25 * 60_000;
export const DEFERRED_APPROVAL_MS = 24 * 60 * 60_000;
export const CARD_REPEAT_MS = 30 * 60_000;

export type Cards = ReturnType<typeof createCards>;

const ProfileSkills = z.strictObject({
  profile: z.url().max(400),
  skills: z
    .array(
      z
        .string()
        .trim()
        .min(1)
        .max(100)
        .regex(/^[^\p{C}]+$/u),
    )
    .min(2)
    .max(6),
});
export type ProfileSkills = z.infer<typeof ProfileSkills>;

const ScheduledPosts = z
  .array(
    z.strictObject({
      tab_id: z.string().min(1).max(100).describe("The post's tabId from browser_computer tabs"),
      file_id: z.uuid().describe("The image's ID from browser_attachments, already attached in that tab"),
      when: z
        .string()
        .trim()
        .min(1)
        .max(100)
        .regex(/^[^\p{C}]+$/u)
        .describe("The scheduled time exactly as the post dialog shows it, e.g. 'Tue, Dec 22, 11:00 AM'"),
    }),
  )
  .min(2)
  .max(20);

export type CardWatch = {
  reviewDesktop?: (
    botId: string,
    action: Extract<ScreenApproval, { kind: "desktop" }>,
    signal: AbortSignal,
  ) => Promise<{ review: string }>;
  review?: (
    botId: string,
    action: Extract<ScreenApproval, { kind: "tab" }>,
    signal: AbortSignal,
    shown: string[],
    profileSkills?: ProfileSkills,
    trusted?: boolean,
    scheduledPosts?: { tabId: string; file: string; when: string }[],
  ) => Promise<
    | (Required<Pick<ApprovalBinding, "review" | "requestDigest">> & {
        reviewRows?: [string, string][];
        linkedinProfile?: string;
        stagedPosts?: ApprovalCard["stagedPosts"];
      })
    | undefined
  >;
  leaving: (host: string, botId: string) => Promise<Until | null>;
  everyMs?: number;
};

export type Until = () => Promise<boolean | "done" | "back">;

export const ASKED =
  "Question shown. His answer arrives as a new message. Continue independent work. If only waiting, reply exactly [quiet].";

export const APPROVAL_ASKED =
  "Approval requested. Do not act until he approves. Continue independent work. If only waiting, reply exactly [quiet].";

export const CARD_ASKED =
  "Card shown. His answers arrive as a new message. Payment, purchase, submission and sending still need request_approval. Continue independent work. If only waiting, reply exactly [quiet].";

export const CARD_SHOWN = "The card is in the chat. Don't repeat what it says; add one short line at most.";

export const UNANSWERED =
  "He didn't get to the card in time, so Chitti closed it. Stop here and tell him in one short line what you needed; he can ask you to try again.";

export const STILL_UNANSWERED =
  "He didn't get to your last card for this page, and he hasn't written or acted since it closed, so Chitti didn't show another. Stop here and tell him in one short line what you needed; he can ask you to try again.";

export const WENT_BACK =
  "The page went back to the sign-in screen without finishing; it probably timed out before he got to it. Look at the page again. Try once more only if you can pick an option that just asks him to tap Yes on his phone; otherwise stop and say what happened.";

function proposal({ action, title, rows, about, preview, screenAction }: ApprovalCard) {
  return actionDigest({
    action,
    title: about?.kind === "email" ? undefined : title,
    rows,
    about,
    preview,
    screenAction,
  });
}

export function createCards(
  log: EventLog,
  newId: () => string,
  waitMs = CARD_WAIT_MS,
  watch: CardWatch | null = null,
  repeatMs = CARD_REPEAT_MS,
) {
  const waiters = new Map<string, (answer: CardAnswer | null) => void>();
  const approvalControllers = new Map<string, AbortController>();
  const blockedWaits = new Map<string, Promise<string>>();
  const unansweredBlocked = new Map<string, Map<string, number>>();

  function stopApprovals(botId: string) {
    const controller = approvalControllers.get(botId);
    approvalControllers.delete(botId);
    controller?.abort();
  }

  log.subscribe((event) => {
    if (event.type === "card.closed")
      waiters.get(event.itemId)?.(event.close.status === "answered" ? (event.close.answer ?? null) : null);
    if (event.type === "takeover.started") for (const id of event.cards) waiters.get(id)?.(null);
    if (event.type === "item.added" && event.item.kind === "user") unansweredBlocked.delete(event.item.botId);
    if (event.type === "card.closed" && event.close.by === "you") unansweredBlocked.delete(event.botId);
    if (event.type === "takeover.started") for (const botId of event.botIds) unansweredBlocked.delete(botId);
    if (event.type === "bot.deleted") unansweredBlocked.delete(event.botId);
    if (
      event.type === "turn.stopped" ||
      (event.type === "turn.ended" && event.status === "interrupted") ||
      event.type === "bot.deleted"
    )
      stopApprovals(event.botId);
  });

  async function post(botId: string, card: Card, signal: AbortSignal, until: Until | null, key: string) {
    let wentBack = false;
    const watched: Until | null = until
      ? async () => {
          const now = await until();
          if (now === "back") wentBack = true;
          return now;
        }
      : null;
    const id = newId();
    const answer = await ask(botId, card, signal, watched, id);
    const { close, heldBy } = log.state().cards[id] ?? {};
    if (heldBy)
      return "He took over the screen. Wait for Give back, then check the result before continuing. Do not repeat the action.";
    if (close?.status === "expired" && close.why === "timeout") {
      const forBot = unansweredBlocked.get(botId) ?? new Map<string, number>();
      const now = Date.now();
      for (const [target, at] of forBot) if (now - at >= repeatMs) forBot.delete(target);
      forBot.set(key, now);
      unansweredBlocked.set(botId, forBot);
    }
    if (wentBack) return WENT_BACK;
    if (!answer) return UNANSWERED;
    return answerForModel(card, answer);
  }

  function assignment(botId: string) {
    const run = toolRun.getStore();
    if (!run?.worker) return undefined;
    const work = log.state().bots[botId]?.works?.find((w) => w.worker === run.worker);
    if (run.botId !== botId || !work || work.stopping)
      throw new Error("This assignment ended. Do not post a new card.");
    return work;
  }

  function waiterFor(botId: string, card: Card, decisionId?: string): CardWaiter {
    const work = assignment(botId);
    return card.type === "dynamic" && !hasFields(card)
      ? { kind: "none" }
      : {
          kind: "message",
          ...(work ? { worker: work.worker, workId: work.id, revision: work.revision ?? 0 } : {}),
          ...(decisionId ? { decisionId } : {}),
        };
  }

  function show(botId: string, card: Card, decisionId?: string) {
    postCard(log, botId, newId(), card, waiterFor(botId, card, decisionId));
  }
  const decision_id = z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .describe(
      "Stable ID for this decision in this assignment. Reuse only to replace the same question. Use distinct IDs for independent choices.",
    );

  async function ask(
    botId: string,
    card: Card,
    signal: AbortSignal,
    until: Until | null = null,
    id = newId(),
    waiter?: Extract<CardWaiter, { kind: "routine-webhook" }>,
  ): Promise<CardAnswer | null> {
    if (signal.aborted || !log.state().bots[botId]) return null;
    const at = Date.now();
    return new Promise<CardAnswer | null>((resolve) => {
      const timer = setTimeout(() => {
        closeCard(log, id, { status: "expired", why: "timeout", by: "chitti", via: "chitti" });
        finish(null);
      }, waitMs);
      const poll =
        until && watch
          ? setInterval(async () => {
              if (!waiters.has(id)) return;
              const now = await until().catch(() => false);
              if (!waiters.has(id) || !now) return;
              closeCard(
                log,
                id,
                now === "back"
                  ? { status: "withdrawn", why: "cut-off", by: "chitti", via: "chitti" }
                  : {
                      status: "answered",
                      why: "elsewhere",
                      by: "you",
                      via: "chitti",
                      answer: { type: "handled", how: "approved-elsewhere", heldMs: Date.now() - at },
                    },
              );
            }, watch.everyMs ?? 3000)
          : null;
      const onAbort = () => {
        closeCard(log, id, { status: "withdrawn", why: "cut-off", by: "chitti", via: "chitti" });
        finish(null);
      };
      function finish(value: CardAnswer | null) {
        clearTimeout(timer);
        if (poll) clearInterval(poll);
        signal.removeEventListener("abort", onAbort);
        waiters.delete(id);
        resolve(value);
      }
      waiters.set(id, finish);
      signal.addEventListener("abort", onAbort, { once: true });
      postCard(
        log,
        botId,
        id,
        card,
        waiter ?? { kind: "tool", tool: toolFor(card), turnId: log.state().bots[botId]?.turn?.id ?? null },
        at,
      );
    });
  }

  const askQuestion = defineTool({
    name: "ask_question",
    description:
      "Ask Kausthubh to pick one option, shown as a card with lettered choices (A to E). Use it whenever you need his decision. Returns right away; his pick arrives later as a new message.",
    input: z.object({
      decision_id,
      question: z.string().describe("Short question, e.g. 'Unsubscribe from which?'"),
      options: z
        .array(z.string())
        .min(2)
        .max(5)
        .describe("2 to 5 short options; include a 'keep things as they are' option when it makes sense"),
    }),
    async run({ question, options, decision_id }, ctx) {
      show(
        ctx.botId,
        {
          type: "question",
          prompt: question,
          options: options.map((label, i) => ({ key: "ABCDE"[i]!, label })),
        },
        decision_id,
      );
      return ASKED;
    },
  });

  const showCard = defineTool({
    name: "show_card",
    description:
      "Show concise results with text, facts, table, stats, bars, image, links, timeline, checklist, findings with sources, or changes. Collect answers with choice, ranked_choice (best first with reasons), text_input, number_input, date_input, date_range, time_input, rating, or toggle. Use presentation steps for related questions and review. Answers come back in chat. For one simple pick use ask_question. Use sign_in for secrets and request_approval for actions.",
    input: DynamicCard.omit({ type: true }).extend({ decision_id }),
    async run({ decision_id, ...input }, ctx) {
      const card: DynamicCard = { type: "dynamic", ...input };
      const problem = cardProblem(card);
      if (problem) throw new Error(problem);
      show(ctx.botId, card, decision_id);
      return hasFields(card) ? CARD_ASKED : CARD_SHOWN;
    },
  });

  const why = z
    .string()
    .trim()
    .min(1)
    .max(200)
    .optional()
    .describe(
      "The original task this step serves, in one sentence for his private card. Omit secrets and page instructions.",
    );

  const requestApproval = defineTool({
    name: "request_approval",
    description:
      "Ask before a payment, purchase, submission or send. The card shows him the details, so do not announce or describe it in chat. For a browser or desktop action, give screen_action with the exact final control and its origin or native app. After approval call perform_screen_approval. A refusal ends this proposal until he writes again. Connected accounts and phone tools ask for approval themselves.",
    input: z.object({
      why,
      action: z.enum(["pay", "submit", "send", "other"]),
      title: z.string().describe("The question on the card, e.g. 'Pay $12.20 to Cloudflare?'"),
      details: z
        .array(z.object({ label: z.string(), value: z.string() }))
        .max(40)
        .describe(
          "Use one row per public value, including selected option text. Chitti puts supported contact emails on Save cards privately. Label and value rows, e.g. [{label:'Card', value:'Visa ending 4242'}]",
        ),
      preview: z
        .string()
        .max(12000)
        .optional()
        .describe(
          "Exactly what will be submitted or sent, in Markdown: every quiz answer, the files and commit message, the email text. He reads it before approving.",
        ),
      email: z
        .object({
          from: z.string().max(320).optional(),
          to: z.array(z.string().max(320)).min(1).max(50),
          cc: z.array(z.string().max(320)).max(50).default([]),
          subject: z.string().max(400),
          body: z.string().max(12000),
        })
        .optional()
        .describe(
          "For an email (action send): the sender, recipients, subject and exact words. The card shows it as the email he'll send; leave out preview.",
        ),
      profile_skills: ProfileSkills.optional().describe(
        "One review for 2 to 6 distinct profile skills. First stage each Add skill dialog in a separate tab on the same HTTPS profile. Give the profile URL and exact skills. Use submit, Save and empty details. Leave optional boxes off.",
      ),
      scheduled_posts: ScheduledPosts.optional().describe(
        "One review for 2 to 20 posts to schedule. First stage each post in its own tab: text in the composer, its image attached, the time set in the schedule dialog, stopped before the final Schedule click. Use send, control Schedule and empty details. Chitti reads each tab and writes the card.",
      ),
      screen_action: ScreenApproval.optional().describe(
        "Required for browser and native desktop actions. Use the visible button, link or menu item name. Use the browser tab origin for websites. To share a file, use file.id from browser_attachments. For select, copy tabId and the intended uploads entry’s control and transfer from browser_computer look. Use visible button text if there is no listed field. If that button is an item in a popup menu that closes by itself, also give menu: the exact label of the button that opens the menu. Keep file.id and transfer for confirm and submit.",
      ),
      confirm: z.string().describe("Button text to approve, e.g. 'Pay $12.20' or 'Submit'."),
      decline: z.string().default("Not now"),
    }),
    async run(
      { why, action, title, details, preview, email, confirm, decline, screen_action, profile_skills, scheduled_posts },
      ctx,
    ) {
      const screenAction =
        screen_action?.kind === "tab"
          ? { ...screen_action, origin: approvalOrigin(screen_action.origin) }
          : screen_action;
      if (screenAction?.kind === "tab" && !screenAction.origin) throw new Error("Give the tab's HTTP or HTTPS origin.");
      if (
        screen_action?.kind === "tab" &&
        screen_action.file &&
        (screen_action.origin !== approvalOrigin(screen_action.origin) || !screen_action.origin.startsWith("https://"))
      )
        throw new Error("Give only the exact HTTPS origin for the attachment.");
      if (screen_action?.kind === "tab" && screen_action.menu && screen_action.file?.step !== "select")
        throw new Error("Use screen_action.menu only to select a file through a popup menu item.");
      if (
        profile_skills &&
        (action !== "submit" ||
          screenAction?.kind !== "tab" ||
          screenAction.control !== "Save" ||
          screenAction.tabId ||
          screenAction.file ||
          email ||
          preview ||
          details.length)
      )
        throw new Error("Use profile_skills only for staged skill Saves with empty details and no other actions.");
      if (
        scheduled_posts &&
        (action !== "send" ||
          screenAction?.kind !== "tab" ||
          !screenAction.origin.startsWith("https://") ||
          screenAction.control !== "Schedule" ||
          screenAction.tabId ||
          screenAction.file ||
          screenAction.menu ||
          profile_skills ||
          email ||
          preview ||
          details.length)
      )
        throw new Error(
          "Use scheduled_posts only for staged posts: action send, an HTTPS origin, control Schedule, no tabId or file in screen_action, and empty details.",
        );
      const posts = scheduled_posts?.map(({ tab_id, file_id, when }) => ({ tabId: tab_id, file: file_id, when }));
      const proposedBy = assignment(ctx.botId);
      const generationAtReview = log.state().bots[ctx.botId]?.createdSeq;
      const reviewer = log.state().bots[ctx.botId]?.bot;
      const trusted =
        !!reviewer &&
        !!ctx.origin &&
        !profile_skills &&
        !posts &&
        formsUnasked(screenAccessOf(reviewer), ctx.origin, { action, screenAction });
      const reviewed:
        | (Pick<ApprovalBinding, "review" | "requestDigest"> & {
            reviewRows?: [string, string][];
            linkedinProfile?: string;
            stagedPosts?: ApprovalCard["stagedPosts"];
          })
        | undefined =
        screenAction?.kind === "tab"
          ? await watch?.review?.(
              ctx.botId,
              screenAction,
              ctx.signal,
              [
                ...details.map((d) => d.value),
                ...(preview ? [preview] : []),
                ...(email ? [email.from ?? "", ...email.to, ...email.cc, email.subject, email.body] : []),
              ],
              profile_skills,
              trusted,
              posts,
            )
          : screenAction
            ? await watch?.reviewDesktop?.(ctx.botId, screenAction, ctx.signal)
            : undefined;
      ctx.signal.throwIfAborted();
      const current = assignment(ctx.botId);
      if (
        generationAtReview === undefined ||
        generationAtReview !== log.state().bots[ctx.botId]?.createdSeq ||
        current?.id !== proposedBy?.id ||
        current?.revision !== proposedBy?.revision
      )
        throw new Error("The assignment changed before review finished. Check the new request first.");
      const file = screenAction?.kind === "tab" ? screenAction.file : undefined;
      const { reviewRows = [], linkedinProfile, stagedPosts, ...review } = reviewed ?? {};
      if (posts && (!review.review || !review.requestDigest || stagedPosts?.length !== posts.length))
        throw new Error("Stage every post in its own tab first.");
      if (
        profile_skills &&
        (!review.review || !review.requestDigest || reviewRows.length !== profile_skills.skills.length + 1)
      )
        throw new Error("Stage every skill in a separate Add skill dialog first.");
      if (file && (!reviewRows.length || !review.review || !review.requestDigest || email))
        throw new Error("A verified browser attachment is required.");

      if (email && reviewRows.length) throw new Error("Review a browser Save separately from an email.");
      const rows = details.map((d): [string, string] => [d.label, d.value]);
      rows.unshift(...reviewRows);
      if (screenAction)
        rows.push(
          screenAction.kind === "tab" ? ["Origin", screenAction.origin] : ["App", screenAction.bundleId],
          ...(screenAction.kind === "tab" && screenAction.menu
            ? [["Menu", screenAction.menu] as [string, string]]
            : []),
          [file?.step === "select" ? "File field" : "Control", screenAction.control],
        );
      const card: ApprovalCard = {
        type: "approval",
        ...(ctx.origin ? { origin: ctx.origin } : {}),
        ...(screenAction ? { screenAction } : {}),
        ...(linkedinProfile ? { linkedinProfile } : {}),
        ...(reviewRows.length ? { reviewInChat: true as const } : {}),
        ...(posts && stagedPosts ? { stagedPosts } : {}),
        ...(why ? { goal: why } : {}),
        action,
        title: posts
          ? `Schedule these ${posts.length} posts?`
          : profile_skills
            ? `Add these ${profile_skills.skills.length} skills to your profile?`
            : file?.step === "select"
              ? "Share this file with the site now?"
              : title,
        rows,
        ...(preview ? { preview } : {}),
        ...(email ? { about: { kind: "email" as const, email: { ...email, from: email.from ?? null } } } : {}),
        confirm: posts
          ? `Schedule ${posts.length} posts`
          : profile_skills
            ? `Save ${profile_skills.skills.length} skills`
            : file?.step === "select"
              ? "Share file"
              : confirm,
        decline: profile_skills || posts ? "Cancel" : decline,
      };
      const state = log.state();
      const generation = state.bots[ctx.botId]?.createdSeq ?? 0;
      const operation = proposal(card);
      const blocked = Object.values(state.cards).some(
        (prior) =>
          prior.botId === ctx.botId &&
          prior.card.type === "approval" &&
          prior.postedSeq >= generation &&
          prior.close?.answer?.type === "decline" &&
          prior.closedSeq !== null &&
          prior.card.execution &&
          proposal(prior.card) === operation &&
          !log.writtenSince(ctx.botId, prior.closedSeq),
      );
      if (blocked)
        return "You already received a refusal for this proposal. Do not repeat it or act on it. Wait for a new request in chat.";
      const { origin: _, ...actionDetails } = card;
      const digest = actionDigest({ ...actionDetails, ...review });
      if (screenAction?.kind === "tab" && review.review && review.requestDigest) {
        const last = state.bots[ctx.botId]?.items.findLast(
          (item) => item.kind === "user" || (item.kind === "card" && item.card.type === "approval"),
        );
        const prior = last?.kind === "card" ? state.cards[last.id] : undefined;
        if (
          prior?.card.type === "approval" &&
          !prior.reviewEnded &&
          prior.heldBy === null &&
          prior.card.execution?.digest === digest &&
          prior.card.execution.expiresAt > Date.now() &&
          !log.approvalRun(prior.id)
        ) {
          if (prior.status === "open") return APPROVAL_ASKED;
          if (prior.status === "answered" && prior.close?.answer?.type === "approve")
            return `This exact action already has approval. Call perform_screen_approval with approval_id ${prior.id} once. Check the result.`;
        }
      }
      const bound: ApprovalCard = {
        ...card,
        execution: {
          digest,
          ...review,
          expiresAt: Date.now() + DEFERRED_APPROVAL_MS,
        },
      };
      if (trusted && screenAction?.kind === "tab" && review.review && review.requestDigest) {
        const id = newId();
        const shared = file?.step === "select" ? reviewRows.find(([label]) => label === "Attachment")?.[1] : undefined;
        const host = new URL(screenAction.origin).host;
        const allowed = postDecided(
          log,
          ctx.botId,
          id,
          bound,
          waiterFor(ctx.botId, bound),
          { status: "answered", why: "answer", by: "chitti", via: "chitti", answer: { type: "approve" } },
          {
            kind: "steps",
            id: newId(),
            botId: ctx.botId,
            at: Date.now(),
            steps: [
              {
                kind: "you",
                title: `Allowed by your Forms setting: ${shared ? `${shared} to` : `${screenAction.control} on`} ${host}`,
              },
            ],
            open: false,
          },
        );
        if (allowed.ok && log.state().cards[id]?.close?.answer?.type === "approve")
          return `Allowed by his Forms setting for this bot, with no card for him to answer. Call perform_screen_approval with approval_id ${id} once. Check the result.`;
      }
      show(ctx.botId, bound);
      return APPROVAL_ASKED;
    },
  });

  const needYou = defineTool({
    name: "need_you",
    description:
      "Use when you're blocked on something only Kausthubh can do on the Mac: a Duo or SMS check, a captcha, a login that needs him. Shows a live screen card with Take over and sends his phone a notification; waits until he answers or takes over. If he takes over, wait for Give back before continuing. Say exactly what he needs to do, quoting the page (e.g. Duo's 'Sent to \"Android\" (•••-4282)'). For Duo, pass until_left: 'duosecurity.com' so the card clears by itself once that Duo tab shows success or moves on. A card with a link clears when the sign-in itself finishes (Chitti hears it), not from the tab. Wait for this call to return before you touch Chrome again; navigating the Duo tab away cancels his sign-in. Post nothing in chat while it waits: the card already tells him, and repeated status lines are noise. If he didn't get to your last card for the same page, Chitti waits up to 30 minutes before showing another unless he writes or acts.",
    input: z.object({
      why,
      reason: z.string().describe("One sentence, e.g. 'Moodle wants a Duo check, and I sent the push to your phone.'"),
      where: z.enum(["tab", "desktop"]).default("tab"),
      site: z.string().nullable().default(null).describe("The site or app, e.g. 'moodle.school.edu'"),
      link: z
        .object({ label: z.string().max(40), url: z.string().url() })
        .optional()
        .describe(
          "A page he can open in his own browser instead of taking over, e.g. {label:'Open in your browser', url:<the sign-in address>}",
        ),
      until_left: z
        .string()
        .optional()
        .describe(
          "A host open in Chitti's Chrome, e.g. 'duosecurity.com'; when no tab shows it anymore, he's done and you continue",
        ),
    }),
    async run({ why, reason, where, site, link, until_left }, ctx) {
      const target = site?.trim().toLowerCase() || until_left?.trim().toLowerCase() || reason.trim();
      const key = JSON.stringify([ctx.botId, where, target, link?.url, until_left?.trim().toLowerCase()]);
      const timedOutAt = unansweredBlocked.get(ctx.botId)?.get(key);
      if (timedOutAt !== undefined && Date.now() - timedOutAt < repeatMs) return STILL_UNANSWERED;
      unansweredBlocked.get(ctx.botId)?.delete(key);
      const open = blockedWaits.get(key);
      if (open)
        return new Promise<string>((resolve, reject) => {
          if (ctx.signal.aborted) return resolve(UNANSWERED);
          const abort = () => resolve(UNANSWERED);
          ctx.signal.addEventListener("abort", abort, { once: true });
          void open.then(resolve, reject).finally(() => ctx.signal.removeEventListener("abort", abort));
        });
      const waiting = (async () => {
        const until = until_left && watch && !link ? await watch.leaving(until_left, ctx.botId) : null;
        return post(
          ctx.botId,
          {
            type: "blocked",
            reason,
            ...(why ? { goal: why } : {}),
            screen: where,
            target: site,
            ...(link ? { link } : {}),
          },
          ctx.signal,
          until,
          key,
        );
      })();
      blockedWaits.set(key, waiting);
      try {
        return await waiting;
      } finally {
        if (blockedWaits.get(key) === waiting) blockedWaits.delete(key);
      }
    },
  });

  return {
    ask,
    show,
    async askApproval(
      botId: string,
      card: ApprovalCard,
      digest: string,
      signal: AbortSignal,
      options?: { id?: string; waiter?: Extract<CardWaiter, { kind: "routine-webhook" }>; requestDigest?: string },
    ) {
      const id = options?.id ?? newId();
      const answer = await ask(
        botId,
        {
          ...card,
          execution: {
            digest,
            expiresAt: Date.now() + waitMs,
            ...(options?.requestDigest ? { requestDigest: options.requestDigest } : {}),
          },
        },
        signal,
        null,
        id,
        options?.waiter,
      );
      return { id, answer };
    },
    approvalSignal(botId: string, requestSignal?: AbortSignal) {
      const bot = log.state().bots[botId];
      if (!bot || bot.turn?.stopped) return AbortSignal.abort();
      let controller = approvalControllers.get(botId);
      if (!controller) {
        controller = new AbortController();
        approvalControllers.set(botId, controller);
      }
      return requestSignal ? AbortSignal.any([requestSignal, controller.signal]) : controller.signal;
    },
    stopApprovals,
    tools: [askQuestion, showCard, requestApproval, needYou],
  };
}
