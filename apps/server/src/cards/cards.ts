import { stripSecrets } from "@chitti/core/assist.logic";
import { toolFor } from "@chitti/core/cards.logic";
import { cardProblem, forEveryApp, hasFields, secretProblem } from "@chitti/core/dynamicCard.logic";
import {
  type ApprovalCard,
  type BlockedCard,
  type Card,
  type CardAnswer,
  type CardState,
  type CardWaiter,
  DynamicCard,
} from "@chitti/core/protocol";
import { typedQuestion, withNames } from "@chitti/core/questions.logic";
import { z } from "zod";
import type { EventLog, WaitingCall } from "../events/eventLog.ts";
import { hostOf } from "../logins/hosts.logic.ts";
import { cardTab } from "../screen/browsers.logic.ts";
import { defineTool, type ToolContext } from "../tools/gateway.ts";
import { toolRun, whileWaiting } from "../tools/runContext.ts";
import { answerForModel } from "./answers.logic.ts";
import { approvalResult, bindingOf, CHANGED, claimApproval } from "./execution.ts";
import { closeCard, postCard, postQuestion, postStep } from "./ledger.ts";

export const waitingNames = z.array(z.string().trim().min(1).max(60)).max(50).optional();

export const CARD_WAIT_MS = 25 * 60_000;
export const DEFERRED_APPROVAL_MS = 24 * 60 * 60_000;
export const CARD_REPEAT_MS = 30 * 60_000;
export const CLOSE_STANDS_MS = 12 * 60 * 60_000;

export type Cards = ReturnType<typeof createCards>;

export type CardWatch = {
  leaving: (host: string, botId: string) => Promise<Until | null>;
  tabs?: (botId: string) => Promise<{ id: string; url: string; title: string }[]>;
  everyMs?: number;
};

export type Until = () => Promise<boolean | "done" | "back">;

export const ASKED =
  "Question shown. His answer arrives as a new message, also while you work. Go on now with everything that doesn't need it, and ask the next question the moment you find it. If only waiting, reply exactly [quiet].";

export const APPROVAL_SHOWN =
  "Approval card shown. It isn't done yet. If he allows it within 24 hours, Chitti does it and the result arrives as a new message. Don't call this again or ask him separately. Continue independent work. If only waiting, reply exactly [quiet].";

export const APPROVAL_ASKED =
  "Approval card shown. Don't do it until he allows it. His answer arrives as a new message. Continue independent work. If only waiting, reply exactly [quiet].";

export const CARD_ASKED =
  "Card shown. His answers arrive as a new message. What he already asked for doesn't wait for this card: do it now. Payment, purchase, submission and sending still need confirm_action. Continue independent work. If only waiting, reply exactly [quiet].";

export const HELPER_ASKED =
  "Card shown. It isn't done yet, and the answer goes to the manager, not to you. Don't do what you asked about until the manager tells you his answer, and don't ask again. Finish what doesn't need his answer, then end with your report: what is done, and what waits for him.";

export const HELPER_QUESTION =
  "Question shown. His answer reaches you here while you work, and the manager gets it too. Go on now with everything that doesn't need it, and don't wait. If you finish first, end with your report: what is done, and what waits for him.";

const STEP_ASKED =
  "Card shown with Take over. His answer arrives as a new message, also while you work. Leave that tab open and alone, and go on now with everything that doesn't wait for it. If only waiting, reply exactly [quiet].";

const HELPER_STEP =
  "Card shown with Take over. His answer reaches you here while you work, and the manager gets it too. Leave that tab open and alone, and go on now with everything that doesn't wait for it. If you finish first, end with your report: what is done, and what waits for him.";

export const askedReply = (managerReply: string, helperReply = HELPER_ASKED) =>
  toolRun.getStore()?.worker ? helperReply : managerReply;

export const CARD_SHOWN = "The card is in the chat. Don't repeat what it says; add one short line at most.";

export const UNANSWERED =
  "He didn't get to the card in time, so Chitti closed it. Stop here and tell him in one short line what you needed; he can ask you to try again.";

export const STILL_UNANSWERED =
  "He didn't get to your last card for this page, and he hasn't written or acted since it closed, so Chitti didn't show another. Stop here and tell him in one short line what you needed; he can ask you to try again.";

export const STILL_CLOSED =
  "He closed your last card for this page less than 12 hours ago and hasn't written since, so Chitti didn't show another. Stop here and tell him in one short line what you needed. A later run may ask once more.";

export const ASK_AGAIN =
  "Chitti is restarting for an update. Your card is still open in his chat. To keep waiting for him, call need_you again with the same arguments.";

export const WENT_BACK =
  "The page went back to the sign-in screen without finishing; it probably timed out before he got to it. Look at the page again. Try once more only if you can pick an option that just asks him to tap Yes on his phone; otherwise stop and say what happened.";

export function createCards(
  log: EventLog,
  newId: () => string,
  waitMs = CARD_WAIT_MS,
  watch: CardWatch | null = null,
  repeatMs = CARD_REPEAT_MS,
  unknownPlaces: (ids: string[]) => string[] = (ids) => ids,
  askedBeforeRestart: readonly string[] = [],
) {
  const waiters = new Map<string, (answer: CardAnswer | null) => void>();
  const approvalControllers = new Map<string, AbortController>();
  const blockedWaits = new Map<string, Promise<string>>();
  const tookOver = new Map<string, number>();
  const stillAsking = new Set(askedBeforeRestart);
  let restarting = false;

  function stopApprovals(botId: string) {
    const controller = approvalControllers.get(botId);
    approvalControllers.delete(botId);
    controller?.abort();
  }

  log.subscribe((event) => {
    if (event.type === "card.closed")
      waiters.get(event.itemId)?.(event.close.status === "answered" ? (event.close.answer ?? null) : null);
    if (event.type === "takeover.started") for (const botId of event.botIds) tookOver.set(botId, event.seq);
    if (event.type === "turn.ended")
      for (const id of [...stillAsking]) {
        if (log.state().cards[id]?.botId !== event.botId) continue;
        stillAsking.delete(id);
        closeCard(log, id, { status: "withdrawn", why: "cut-off", by: "chitti", via: "chitti" });
      }
    if (
      event.type === "turn.stopped" ||
      (event.type === "turn.ended" && event.status === "interrupted") ||
      event.type === "bot.deleted"
    )
      stopApprovals(event.botId);
  });

  function refusal(botId: string, asksTheSame: (card: CardState) => boolean): "closed" | "unanswered" | null {
    const state = log.state();
    const last = Object.values(state.cards).findLast((card) => card.botId === botId && asksTheSame(card));
    const closedSeq = last?.closedSeq;
    if (!last?.close || !closedSeq) return null;
    const { answer, why } = last.close;
    const closed =
      answer?.type === "dismissed" ||
      answer?.type === "decline" ||
      (answer?.type === "login-permission" && answer.decision === "no") ||
      why === "take-over-closed";
    if (!closed && why !== "timeout") return null;
    if (Date.now() - (last.closedAt ?? 0) >= (closed ? CLOSE_STANDS_MS : repeatMs)) return null;
    const wrote = state.bots[botId]?.items.findLast(
      (item) => item.kind === "user" && !item.privateToChat && !item.spoken,
    );
    if (wrote && (log.itemSeq(botId, wrote.id) ?? 0) > closedSeq) return null;
    if (closed) return "closed";
    const answered = Object.values(state.cards).some(
      (card) => card.botId === botId && card.close?.by === "you" && (card.closedSeq ?? 0) > closedSeq,
    );
    return answered || (tookOver.get(botId) ?? 0) > closedSeq ? null : "unanswered";
  }

  async function post(botId: string, card: Card, signal: AbortSignal, until: Until | null, id?: string) {
    let wentBack = false;
    const watched: Until | null = until
      ? async () => {
          const now = await until();
          if (now === "back") wentBack = true;
          return now;
        }
      : null;
    const answer = await ask(botId, card, signal, watched, id, true);
    if (wentBack) return WENT_BACK;
    if (!answer && restarting) return ASK_AGAIN;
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

  function waiterFor(botId: string, card: Card, decisionId?: string, runs?: true, waiting?: string[]): CardWaiter {
    const work = assignment(botId);
    return card.type === "dynamic" && !hasFields(card)
      ? { kind: "none" }
      : {
          kind: "message",
          ...(work ? { worker: work.worker, workId: work.id, revision: work.revision ?? 0 } : {}),
          ...(decisionId ? { decisionId } : {}),
          ...(runs ? { runs } : {}),
          ...(waiting?.length ? { waiting: withNames([], waiting) } : {}),
        };
  }

  function showStep(botId: string, id: string, card: BlockedCard, waiting: string[]) {
    postCard(log, botId, id, card, waiterFor(botId, card, undefined, undefined, waiting));
  }

  function show(botId: string, card: Card, decisionId?: string, id = newId()) {
    postCard(log, botId, id, card, waiterFor(botId, card, decisionId));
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
    staysOpen = false,
  ): Promise<CardAnswer | null> {
    if (signal.aborted || !log.state().bots[botId]) return null;
    const at = Date.now();
    let onEnd = () => {};
    const answered = new Promise<CardAnswer | null>((resolve) => {
      const expire = () => {
        if (log.state().cards[id]?.heldBy) {
          timer = setTimeout(expire, waitMs);
          return;
        }
        closeCard(log, id, { status: "expired", why: "timeout", by: "chitti", via: "chitti" });
        finish(null);
      };
      let timer = setTimeout(expire, waitMs);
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
      onEnd = () => {
        if (!staysOpen) return onAbort();
        stillAsking.add(id);
        finish(null);
      };
      waiters.set(id, finish);
      signal.addEventListener("abort", onAbort, { once: true });
      if (log.state().cards[id]) return;
      postCard(
        log,
        botId,
        id,
        card,
        { kind: "tool", tool: toolFor(card), turnId: log.state().bots[botId]?.turn?.id ?? null },
        at,
      );
    });
    return whileWaiting(answered, onEnd);
  }

  const askQuestion = defineTool({
    name: "ask_question",
    loaded: true,
    description:
      "Ask Kausthubh what only he can answer, the moment you need it. Questions share one card, so never save them up. Asking the same one again adds its waiting names. His answer arrives later as a message.",
    input: z.object({
      decision_id,
      question: z
        .string()
        .trim()
        .min(1)
        .max(120, "Keep the question under 120 characters. Put the long text in body.")
        .describe("Short, e.g. 'Who can be your reference?'"),
      waiting: waitingNames.describe("Items this answer frees, e.g. ['Halden', 'Pinewood']"),
      body: z.string().trim().min(1).max(12000).optional().describe("The full text he reads first"),
      options: z
        .array(z.string().trim().min(1).max(80, "Keep each option under 80 characters. Put the long text in body."))
        .min(2)
        .max(5)
        .optional()
        .describe("Leave out when he has to type it. He can always write his own, so no 'Other'."),
      hint: z.string().trim().min(1).max(120).optional().describe("e.g. 'Name, phone'"),
    }),
    async run({ question, waiting, body, options, hint, decision_id }, ctx) {
      const card: Card = options
        ? {
            type: "question",
            prompt: question,
            ...(body ? { body } : {}),
            options: options.map((label, i) => ({ key: "ABCDE"[i]!, label })),
          }
        : typedQuestion(question, { body, hint });
      const problem = card.type === "dynamic" && (secretProblem(question) ?? cardProblem(card));
      if (problem) throw new Error(problem);
      postQuestion(log, ctx.botId, newId(), card, waiterFor(ctx.botId, card, decision_id, undefined, waiting));
      return askedReply(ASKED, HELPER_QUESTION);
    },
  });

  const closeOwnCard = defineTool({
    name: "close_card",
    loaded: true,
    description: "Take back one of your open cards when what it says or asks is out of date.",
    input: z.object({ card: z.string().min(1).max(128) }),
    async run({ card: id }, { botId }) {
      const card = log.state().cards[id];
      if (card?.botId !== botId || card.status !== "open" || card.waiter.kind !== "message")
        return "That card isn't open in your chat.";
      closeCard(log, id, { status: "withdrawn", why: "withdrawn", by: "chitti", via: "chitti" });
      return "Closed. If he still needs to know or decide something, say what is true now.";
    },
  });

  const showCard = defineTool({
    name: "show_card",
    description:
      "Show concise results with text, facts, table, stats, bars, image, links, timeline, checklist, findings with sources, changes, places from find_places on a map, a booking, or a flight. When none of those fits, lay the card out yourself with custom: rows of text, badges, icons, pictures, meters and trends. Collect answers with choice, ranked_choice (best first with reasons), text_input, number_input, date_input, date_range, time_input, rating, or toggle. He sees one question at a time and reviews his answers before sending when there are two or more. Answers come back in chat. For one simple pick use ask_question. Use sign_in for secrets and confirm_action for actions.",
    input: DynamicCard.omit({ type: true, drawn: true, presentation: true }).extend({ decision_id }),
    async run({ decision_id, ...input }, ctx) {
      const card: DynamicCard = { type: "dynamic", ...input };
      const problem = cardProblem(card);
      if (problem) throw new Error(problem);
      const madeUp = unknownPlaces(card.blocks.flatMap((block) => (block.type === "places" ? block.places : [])));
      if (madeUp.length)
        throw new Error(`Google Maps never gave you ${madeUp.join(", ")}. Call find_places and use its ids.`);
      show(ctx.botId, forEveryApp(card), decision_id);
      return hasFields(card) ? askedReply(CARD_ASKED, HELPER_QUESTION) : CARD_SHOWN;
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

  const needYou = defineTool({
    name: "need_you",
    loaded: true,
    description:
      "The one way to hand Kausthubh a step only he can do on the Mac: a captcha, a passkey, a tap on his phone (Duo), a card form Chitti can't fill. For a password or code, use sign_in with ask_him. Shows a live screen card with Take over and notifies his phone; waits until he answers, or takes over and gives the screen back. With waiting it returns at once. Say exactly what he needs to do, quoting the page (e.g. Duo's 'Sent to \"Android\" (•••-4282)'). For Duo, pass until_left: 'duosecurity.com' so the card clears by itself once that Duo tab shows success or moves on. A card with a link clears when the sign-in itself finishes (Chitti hears it), not from the tab. While it waits, don't touch Chrome: leaving the Duo tab cancels his sign-in. Post nothing in chat; the card tells him.",
    input: z.object({
      why,
      reason: z.string().describe("One sentence, e.g. 'Moodle wants a Duo check, and I sent the push to your phone.'"),
      where: z.enum(["tab", "desktop"]).default("tab"),
      site: z.string().nullable().default(null).describe("The site or app, e.g. 'moodle.school.edu'"),
      tab: z
        .string()
        .max(100)
        .optional()
        .describe("The id of the tab he should act in. Leave it out unless this tool lists the open tabs and asks"),
      control: z
        .string()
        .trim()
        .max(200)
        .optional()
        .describe(
          "The one field or button in the tab he needs first, by its label or text on the page, e.g. 'Code'. His phone opens with it in view",
        ),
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
      waiting: waitingNames.describe(
        "For a bot check among other work: the items that wait for it, e.g. ['Halden']. Go on with the others; his answer arrives as a message",
      ),
    }),
    async run({ why, reason, where, site, tab, control, link, until_left, waiting: names }, ctx) {
      const target = site?.trim().toLowerCase() || until_left?.trim().toLowerCase() || null;
      const asksTheSame = ({ card }: CardState) =>
        card.type === "blocked" &&
        card.screen === where &&
        card.target === target &&
        card.link?.url === link?.url &&
        (target !== null || card.reason === reason);
      const before = [...stillAsking]
        .flatMap((id) => log.state().cards[id] ?? [])
        .find((card) => card.botId === ctx.botId && asksTheSame(card));
      if (before) stillAsking.delete(before.id);
      if (before?.close?.answer) return answerForModel(before.card, before.close.answer);
      const refused = refusal(ctx.botId, asksTheSame);
      if (refused) return refused === "closed" ? STILL_CLOSED : STILL_UNANSWERED;
      const tabs = where === "tab" && watch?.tabs ? await watch.tabs(ctx.botId).catch(() => []) : [];
      const page = cardTab(tabs, target, tab);
      if ("choices" in page && !link)
        return `Nothing was shown to him: Chitti can't tell which tab he should act in. Call need_you again with tab set to one of these ids:\n${page.choices.map(({ id, title, url }) => `- ${id}: ${stripSecrets(`${title} ${hostOf(url) ?? ""}${URL.parse(url)?.pathname ?? ""}`)}`).join("\n")}`;
      const itsTab = "tab" in page ? page.tab : undefined;
      const card: Card = {
        type: "blocked",
        reason,
        ...(why ? { goal: why } : {}),
        screen: where,
        target,
        ...(itsTab ? { tab: itsTab } : {}),
        ...(control ? { control } : {}),
        ...(link ? { link } : {}),
      };
      if (names?.length) {
        postStep(log, ctx.botId, newId(), card, waiterFor(ctx.botId, card, undefined, undefined, names));
        return askedReply(STEP_ASKED, HELPER_STEP);
      }
      const key = JSON.stringify([ctx.botId, where, itsTab, target ?? reason.trim(), link?.url]);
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
        return post(ctx.botId, card, ctx.signal, until, before?.status === "open" ? before.id : undefined);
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
    refusal,
    show,
    showStep,
    assignment,
    askApproval(
      { botId: caller, call, approval }: ToolContext,
      botId: string,
      card: ApprovalCard,
      digest: string,
      options: {
        id?: string;
        requestDigest?: string;
        changed?: string;
        expiresAt?: number;
      } & Pick<WaitingCall, "use" | "quiet"> = {},
    ): string | null {
      const { id = newId(), requestDigest, changed, expiresAt = Infinity, use, quiet } = options;
      if (approval) {
        if (bindingOf(log.state().cards[approval]?.card)?.digest !== digest) throw new Error(changed ?? CHANGED);
        const { previous } = claimApproval(log, botId, approval, digest, (answer) => answer?.type === "approve");
        return previous && approvalResult(previous);
      }
      if (!call) throw new Error("This tool can't ask for approval here.");
      const execution = {
        digest,
        expiresAt: Math.min(expiresAt, Date.now() + DEFERRED_APPROVAL_MS),
        ...(requestDigest ? { requestDigest } : {}),
      };
      log.keepCall(id, { ...call, caller, use, quiet });
      postCard(log, botId, id, { ...card, execution }, waiterFor(botId, card, undefined, true));
      return askedReply(APPROVAL_SHOWN);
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
    leaveForRestart(): string[] {
      restarting = true;
      const left = [...waiters].filter(([id]) => log.state().cards[id]?.type === "blocked");
      for (const [, finish] of left) finish(null);
      return [...left.map(([id]) => id), ...stillAsking];
    },
    tools: [askQuestion, showCard, closeOwnCard, needYou],
  };
}
