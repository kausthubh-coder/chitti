import { pickedText } from "@chitti/core/chat.logic";
import { answerLines, cardProblem, hasFields } from "@chitti/core/dynamicCard.logic";
import { type ApprovalCard, type Card, type CardAnswer, type ChatItem, DynamicCard } from "@chitti/core/protocol";
import { z } from "zod";
import type { EventLog } from "../events/eventLog.ts";
import { defineTool } from "../tools/gateway.ts";

export const CARD_WAIT_MS = 25 * 60_000;

export function answerForModel(card: Card, answer: CardAnswer): string {
  if (answer.type === "option" && card.type === "question") {
    const label = card.options.find((o) => o.key === answer.key)?.label ?? answer.key;
    return `On your question "${card.prompt}", Kausthubh picked ${answer.key}: ${label}.`;
  }
  if (card.type === "dynamic" && answer.type === "values") {
    const lines = answerLines(card, answer.values).map((l) => `- ${l.label}: ${l.text}`);
    return `On your card "${card.title}", Kausthubh answered:\n${lines.join("\n")}`;
  }
  if (card.type === "dynamic" && answer.type === "dismissed")
    return `Kausthubh closed your card "${card.title}" without answering. Don't ask again unless he brings it up.`;
  if (answer.type === "secret")
    return answer.result === "saved"
      ? "Kausthubh entered the login privately; Chitti typed it and saved it to 1Password. Look at the page."
      : "Kausthubh entered it privately and Chitti typed it. Look at the page.";
  if (answer.type === "login-permission")
    return answer.decision === "no"
      ? "Kausthubh said no to using that login."
      : "Kausthubh allowed that login. Call sign_in again.";
  if (answer.type === "access")
    return answer.decision === "no"
      ? "Kausthubh said no to that on his phone. Don't try it again; tell him briefly what you'll do instead."
      : "Kausthubh allowed it. Call the phone tool again.";
  const asked = card.type === "approval" ? ` "${card.title}"` : "";
  if (answer.type === "approve") return `Kausthubh approved${asked}. Go ahead.`;
  if (answer.type === "decline")
    return `Kausthubh said no${asked ? ` to${asked}` : ""}. Don't do it; tell him briefly what you'll do instead.`;
  if (answer.type === "handled")
    return answer.how === "took-over"
      ? `Kausthubh took over the screen for ${Math.round(answer.heldMs / 1000)} seconds and gave it back. Look at the screen again before you continue.`
      : "Kausthubh says he handled it on his side (for example approved the Duo push). Continue.";
  return "Kausthubh dismissed this.";
}

export function answerItem(card: Card, answer: CardAnswer, botId: string, id: string, at: number): ChatItem | null {
  if (answer.type === "option" && card.type === "question")
    return { kind: "user", id, botId, at, text: pickedText(card, answer.key) };
  if (card.type !== "approval" || !LINE_AFTER.has(card.action)) return null;
  const title = answer.type === "approve" ? approvedLine(card) : answer.type === "decline" ? "You said no" : null;
  return title ? { kind: "steps", id, botId, at, steps: [{ kind: "you", title }], open: false } : null;
}

const LINE_AFTER = new Set<ApprovalCard["action"]>(["pay", "submit", "send"]);

function approvedLine(card: ApprovalCard): string {
  if (card.about?.kind === "email") return `You approved sending "${card.about.email.subject}"`;
  if (card.action === "pay") return `You approved ${card.confirm.replace(/^Pay\b\s*/i, "")}`.trim();
  return "You approved";
}

export type Cards = ReturnType<typeof createCards>;

export type CardWatch = {
  leaving: (host: string, botId: string) => Promise<Until | null>;
  answer: (botId: string, itemId: string, answer: CardAnswer) => void;
  everyMs?: number;
};

export type Until = () => Promise<boolean | "done" | "back">;

export const ASKED =
  "The card is up for him. His pick arrives later as a new message. Keep going with anything that doesn't depend on it; when nothing is left, end your turn without repeating the question in chat.";

export const APPROVAL_ASKED =
  "The approval card is up for him. Don't do this until a message says he approved it. Keep going with anything that doesn't depend on it; when nothing is left, end your turn without repeating the request in chat.";

export const CARD_ASKED =
  "The card is up for him. His answers arrive later as a new message. Keep going with anything that doesn't depend on them; when nothing is left, end your turn without repeating the card in chat. This card is not an approval: paying, buying, submitting or sending still needs request_approval.";

export const CARD_SHOWN = "The card is in the chat. Don't repeat what it says; add one short line at most.";

export const UNANSWERED =
  "He didn't get to the card in time, so Chitti closed it. Stop here and tell him in one short line what you needed; he can ask you to try again.";

export const WENT_BACK =
  "The page went back to the sign-in screen without finishing; it probably timed out before he got to it. Look at the page again. Try once more only if you can pick an option that just asks him to tap Yes on his phone; otherwise stop and say what happened.";

export function createCards(log: EventLog, newId: () => string, waitMs = CARD_WAIT_MS, watch: CardWatch | null = null) {
  const waiters = new Map<string, (answer: CardAnswer) => boolean>();
  const owners = new Map<string, string>();
  const releases = new Map<string, (stopped: boolean) => void>();

  async function post(botId: string, card: Card, signal: AbortSignal, until: Until | null = null) {
    let wentBack = false;
    const watched: Until | null = until
      ? async () => {
          const now = await until();
          if (now === "back") wentBack = true;
          return now;
        }
      : null;
    const answer = await ask(botId, card, signal, watched);
    if (wentBack) return WENT_BACK;
    if (!answer) return UNANSWERED;
    return answerForModel(card, answer);
  }

  function show(botId: string, card: Card) {
    log.append({ type: "item.added", item: { kind: "card", id: newId(), botId, at: Date.now(), card, answer: null } });
  }

  async function ask(
    botId: string,
    card: Card,
    signal: AbortSignal,
    until: Until | null = null,
    id = newId(),
  ): Promise<CardAnswer | null> {
    if (signal.aborted) return null;
    const at = Date.now();
    const watching = until && watch ? watch : null;
    log.append({ type: "item.added", item: { kind: "card", id, botId, at, card, answer: null, waits: true } });
    const answer = await new Promise<CardAnswer | null>((resolve) => {
      const close = () => {
        const item = log.state().bots[botId]?.items.find((i) => i.id === id);
        if (item?.kind === "card" && !item.answer)
          log.append({ type: "card.answered", botId, itemId: id, answer: { type: "dismissed" } });
      };
      const timer = setTimeout(() => {
        close();
        finish(null);
      }, waitMs);
      const poll = watching
        ? setInterval(async () => {
            if (!waiters.has(id)) return;
            const now = await until!().catch(() => false);
            if (now === "back") watching.answer(botId, id, { type: "dismissed" });
            else if (now)
              watching.answer(botId, id, { type: "handled", how: "approved-elsewhere", heldMs: Date.now() - at });
          }, watching.everyMs ?? 3000)
        : null;
      const onAbort = () => {
        close();
        finish(null);
      };
      function finish(value: CardAnswer | null) {
        clearTimeout(timer);
        if (poll) clearInterval(poll);
        signal.removeEventListener("abort", onAbort);
        waiters.delete(id);
        owners.delete(id);
        releases.delete(id);
        resolve(value);
      }
      owners.set(id, botId);
      releases.set(id, (stopped) => {
        if (stopped) close();
        finish(null);
      });
      waiters.set(id, (value) => {
        if (signal.aborted) return false;
        finish(value);
        return true;
      });
      signal.addEventListener("abort", onAbort, { once: true });
      if (signal.aborted) onAbort();
    });
    return answer;
  }

  const askQuestion = defineTool({
    name: "ask_question",
    description:
      "Ask Kausthubh to pick one option, shown as a card with lettered choices (A to E). Use it whenever you need his decision. Returns right away; his pick arrives later as a new message.",
    input: z.object({
      question: z.string().describe("Short question, e.g. 'Unsubscribe from which?'"),
      options: z
        .array(z.string())
        .min(2)
        .max(5)
        .describe("2 to 5 short options; include a 'keep things as they are' option when it makes sense"),
    }),
    async run({ question, options }, ctx) {
      show(ctx.botId, {
        type: "question",
        prompt: question,
        options: options.map((label, i) => ({ key: "ABCDE"[i]!, label })),
      });
      return ASKED;
    },
  });

  const showCard = defineTool({
    name: "show_card",
    description:
      "Show Kausthubh a card you compose from blocks, to lay out results clearly or to collect several answers at once. Display blocks: text, facts, table, stats, bars, image, links. Answer blocks: choice, text_input, number_input, date_input, rating, toggle. With answer blocks he gets a phone notification and his answers arrive later as a new message; without them it just sits in the chat. For one simple pick use ask_question. Never for passwords or codes (sign_in), and never instead of request_approval.",
    input: DynamicCard.omit({ type: true }),
    async run(input, ctx) {
      const card: DynamicCard = { type: "dynamic", ...input };
      const problem = cardProblem(card);
      if (problem) throw new Error(problem);
      show(ctx.botId, card);
      return hasFields(card) ? CARD_ASKED : CARD_SHOWN;
    },
  });

  const requestApproval = defineTool({
    name: "request_approval",
    description:
      "Required before any payment, purchase, renewal, booking with a charge, or submitting anything on his behalf (assignments, forms, applications, sending mail). Shows an approval card and a phone notification. Returns right away; his answer arrives later as a new message, and you act only if it says he approved.",
    input: z.object({
      action: z.enum(["pay", "submit", "send", "other"]),
      title: z.string().describe("The question on the card, e.g. 'Pay $12.20 to Cloudflare?'"),
      details: z
        .array(z.object({ label: z.string(), value: z.string() }))
        .max(6)
        .describe("Label and value rows, e.g. [{label:'Card', value:'Visa ending 4242'}]"),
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
      confirm: z.string().describe("Button text to approve, e.g. 'Pay $12.20' or 'Submit'"),
      decline: z.string().default("Not now"),
    }),
    async run({ action, title, details, preview, email, confirm, decline }, ctx) {
      show(ctx.botId, {
        type: "approval",
        action,
        title,
        rows: details.map((d): [string, string] => [d.label, d.value]),
        ...(preview ? { preview } : {}),
        ...(email ? { about: { kind: "email" as const, email: { ...email, from: email.from ?? null } } } : {}),
        confirm,
        decline,
      });
      return APPROVAL_ASKED;
    },
  });

  const needYou = defineTool({
    name: "need_you",
    description:
      "Use when you're blocked on something only Kausthubh can do on the Mac: a Duo or SMS check, a captcha, a login that needs him. Shows a live screen card with Take over and sends his phone a notification; waits until he handles it or gives the Mac back. Say exactly what he needs to do, quoting the page (e.g. Duo's 'Sent to \"Android\" (•••-4282)'). For Duo, pass until_left: 'duosecurity.com' so the card clears by itself once that Duo tab shows success or moves on. A card with a link clears when the sign-in itself finishes (Chitti hears it), not from the tab. Wait for this call to return before you touch Chrome again; navigating the Duo tab away cancels his sign-in. Post nothing in chat while it waits: the card already tells him, and repeated status lines are noise.",
    input: z.object({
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
    async run({ reason, where, site, link, until_left }, ctx) {
      const until = until_left && watch && !link ? await watch.leaving(until_left, ctx.botId) : null;
      return post(
        ctx.botId,
        { type: "blocked", reason, screen: where, target: site, ...(link ? { link } : {}) },
        ctx.signal,
        until,
      );
    },
  });

  return {
    ask,
    tools: [askQuestion, showCard, requestApproval, needYou],
    release(botId: string, stopped = false): string[] {
      const released = [...owners].filter(([, owner]) => owner === botId).map(([id]) => id);
      for (const id of released) releases.get(id)?.(stopped);
      return released;
    },
    deliver(itemId: string, answer: CardAnswer) {
      return waiters.get(itemId)?.(answer) ?? false;
    },
  };
}
