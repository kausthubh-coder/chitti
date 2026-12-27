import { ACCESSORIES, type AccessoryMark, accessoryMarks } from "./accessories.logic.ts";
import { approvalSummary, paymentView } from "./approval.logic.ts";
import { attentionOf } from "./attention.logic.ts";
import { AVATAR_INK, AVATAR_WHITE, type AvatarFace, blobPath } from "./avatar.logic.ts";
import { botName } from "./bots.logic.ts";
import { detailRows } from "./cardFacts.logic.ts";
import { cardCue } from "./cards.logic.ts";
import { activity, andList, cardAsked, needsHim, showsAsNew, talkText } from "./chat.logic.ts";
import { connectTitle } from "./connections.logic.ts";
import { fieldsOf, hasFields } from "./dynamicCard.logic.ts";
import { poseOf } from "./facePoses.ts";
import { countLine, jobView, liveList, nowLine, pace } from "./jobList.logic.ts";
import { plainMarkdown } from "./markdown.logic.ts";
import { startedByHim } from "./origin.logic.ts";
import { looksSecret } from "./phone.logic.ts";
import {
  type ApprovalCard,
  type AppState,
  type Bot,
  type BotNotice,
  type BotState,
  type CardAnswer,
  type CardState,
  CHAT_ORIGIN,
  type LiveNotice,
  type NoticeFace,
  type NoticesMessage,
} from "./protocol.ts";
import { openQuestions, questionOf } from "./questions.logic.ts";
import { threadAskLabel } from "./t3Card.logic.ts";
import { TOKENS } from "./tokens.gen.ts";

export const LIVE_AFTER_MS = 60_000;
export const REMIND_AFTER_MS = 60 * 60_000;
export const PRIVATE_MESSAGE = "I have something for you that looks private. Open the chat to read it.";

const FITS = { letters: 420, lines: 9 };
const MOST_LINES = 6;

type Line = BotNotice["lines"][number];
type Ask = Pick<BotNotice, "actions" | "choices"> & { text: string };

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);
const fits = (text: string) => text.length <= FITS.letters && text.split("\n").length <= FITS.lines;
const mayHoldCode = (text: string) => looksSecret(text) && /\d/.test(text);
const told = (text: string) => (looksSecret(text) ? PRIVATE_MESSAGE : clip(plainMarkdown(text), 600));

export function noticeFace(bot: Bot, face: AvatarFace): NoticeFace {
  const colors = TOKENS.light;
  const paint = (name: AccessoryMark["fill"]) =>
    name && (name === "ink" ? AVATAR_INK : name === "white" ? AVATAR_WHITE : colors[name]);
  const marks = bot.accessory ? accessoryMarks(bot.accessory, bot.blob, bot.color, false) : [];
  return {
    shape: blobPath(bot.blob),
    color: colors[bot.color],
    values: Object.values(poseOf(face)).flatMap((part) =>
      Object.values(part).map((value) => Math.round(value * 100) / 100),
    ),
    follows: bot.accessory ? ACCESSORIES[bot.accessory].follows : "body",
    marks: marks.map((mark) => ({ ...mark, fill: paint(mark.fill), stroke: paint(mark.stroke) })),
  };
}

function approvalText(card: ApprovalCard) {
  if (card.about?.kind === "email") {
    const { to, cc, bcc = [], subject, body } = card.about.email;
    return [
      `Send this to ${andList(to)}?`,
      cc.length ? `Cc ${andList(cc)}` : "",
      bcc.length ? `Bcc ${andList(bcc)}` : "",
      subject,
      body,
    ];
  }
  if (card.about?.kind === "pr") return [card.title, approvalSummary(card) ?? ""];
  return [
    card.title,
    card.goal ?? "",
    ...(card.payment ? [approvalSummary(card), paymentView(card).warning] : []),
    ...detailRows(card).map(({ label, value }) => `${label}: ${value}`),
    card.preview ?? "",
    card.file ? `File: ${card.file.name}` : "",
  ];
}

const YES = { send: "Send", post: "Post", delete: "Delete", use: "Allow", merge: "Merge", other: "Approve" };

function approvalAsk(card: ApprovalCard, { botId, id: itemId, editing }: CardState): Ask {
  const text = approvalText(card).filter(Boolean).join("\n");
  const decline = { label: "Not now", itemId, answer: { type: "decline" as const } };
  const open = (label: string, path = `/b/${botId}`) => ({
    text: clip(text, FITS.letters),
    choices: [],
    actions: [{ label, path }, ...(card.answerOnCard ? [] : [decline])],
  });
  const isPrivate = card.about?.kind === "email" ? looksSecret(text) : card.about?.kind !== "pr" && mayHoldCode(text);
  if (isPrivate) return { ...open("Read it"), text: PRIVATE_MESSAGE };
  if (editing) return { ...open("Finish it"), text: "You started changing this email. Open the chat to send it." };
  if (card.action === "pay") return open("Review payment", `/card/${botId}/${itemId}`);
  if (card.action === "submit") return open("Review submission", `/approve/${botId}/${itemId}`);
  if (card.reviewInChat || card.answerOnCard || card.scriptAccess) return open("Review in chat");
  if (!fits(text)) return open("Read it");
  return {
    text,
    choices: [],
    actions: [{ label: YES[card.action], itemId, answer: { type: "approve" } }, decline],
  };
}

function askOf(asked: CardState): Ask {
  const { id, botId, card, fromThread } = asked;
  const answer = (label: string, value: CardAnswer) => ({ label, itemId: id, answer: value });
  const open = (label: string, path = `/b/${botId}`) => ({ label, path });
  const notNow = answer("Not now", { type: "dismissed" });
  const plain = (text: string, reason: string | undefined, ...actions: Ask["actions"]): Ask => ({
    text: reason && !looksSecret(reason) ? `${text}\n${reason}` : text,
    actions,
    choices: [],
  });
  const ask = (text: string, ...actions: Ask["actions"]) =>
    mayHoldCode(text) ? plain(PRIVATE_MESSAGE, undefined, open("Read it"), notNow) : plain(text, undefined, ...actions);
  switch (card.type) {
    case "approval":
      return approvalAsk(card, asked);
    case "question": {
      const short = card.options.length <= 3 && card.options.every(({ label }) => label.length <= 24);
      const listed = short ? [] : card.options.map(({ key, label }) => `${key}. ${label}`);
      const asked = ask([card.prompt, ...listed].join("\n"));
      if (asked.text === PRIVATE_MESSAGE) return asked;
      return {
        ...asked,
        choices: card.options.map(({ key, label }) => answer(short ? label : key, { type: "option", key })),
      };
    }
    case "blocked":
      if (card.box) return plain(card.reason, card.goal, open(`Enter ${card.box.kind}`), notNow);
      return plain(
        mayHoldCode(card.reason) ? cardCue(card) : card.reason,
        undefined,
        open("Take over", `/screen/${botId}?mode=take&item=${id}&screen=${card.screen}`),
      );
    case "login-permission": {
      const text = `Can I use your saved ${card.saved ?? "login"} on ${card.host}?`;
      if (card.choices) return plain(text, card.reason, open(card.saved ? "Choose card" : "Choose login"), notNow);
      const decide = (label: string, decision: "once" | "always" | "no") =>
        answer(label, { type: "login-permission", decision });
      return plain(
        text,
        card.reason,
        decide("Once", "once"),
        ...(fromThread ? [] : [decide("Always", "always")]),
        decide("No", "no"),
      );
    }
    case "phone-access":
      return plain(
        cardCue(card),
        card.reason,
        answer("Once", { type: "access", decision: "once" }),
        answer("Always", { type: "access", decision: "always" }),
        answer("No", { type: "access", decision: "no" }),
      );
    case "dynamic": {
      const question = questionOf(card);
      if (question) return ask(question.prompt, open("Answer"), notNow);
      if (hasFields(card))
        return ask(
          [card.title, ...fieldsOf(card).map(({ label }) => label)].join("\n"),
          open("Answer", `/card/${botId}/${id}`),
          notNow,
        );
      const about = card.blocks.find((block) => block.type === "text")?.text ?? "";
      return plain(card.title, plainMarkdown(about), open("Reconnect"), notNow);
    }
    case "connect":
      return plain(connectTitle(card), card.why, open(card.target.kind === "mcp" ? "Review" : "Connect"), notNow);
    case "webhook-secret":
      return plain("Open Chitti to copy the signing secret for your webhook.", undefined, open("Open"));
    case "watch":
      return ask(card.note);
  }
}

const REMINDER = {
  approval: "I still need your yes.",
  question: "I still need your answer.",
  blocked: "I'm still stuck.",
};

const isQuiet = ({ waiter }: CardState) => waiter?.kind === "message" && waiter.quiet === true;

function reminderOf(asked: CardState): string | null {
  if (questionOf(asked.card)) return REMINDER.question;
  return asked.type in REMINDER ? REMINDER[asked.type as keyof typeof REMINDER] : null;
}

export const wantsReminder = (card: CardState) =>
  card.status === "open" && card.remindedAt === undefined && !isQuiet(card) && reminderOf(card) !== null;

function failuresOf(state: AppState, botId: string) {
  const runs = Object.values(state.failedRuns ?? {}).filter((run) => run.botId === botId);
  const routines = new Set(runs.flatMap((run) => (run.kind === "routine" && run.itemId ? [run.itemId] : [])));
  return runs.filter((run) => run.kind === "routine" || !run.itemId || !routines.has(run.itemId));
}

function newsOf(state: AppState, s: BotState, through: number) {
  const since = s.readAt ?? 0;
  const fresh = (at: number) => at > since && at <= through;
  const cards = attentionOf(state)
    .filter(({ botId }) => botId === s.bot.id)
    .map(({ card }) => state.cards[card.id]!)
    .reverse();
  const failures = failuresOf(state, s.bot.id).filter(({ at }) => fresh(at));
  const timesOf = (asked: CardState[]) => asked.flatMap(({ postedAt = 0, remindedAt = 0 }) => [postedAt, remindedAt]);
  const failedAt = failures.map(({ at }) => at);
  const mayAlert = (at: number) => fresh(at) && !state.notificationsOff && at > (state.notificationsOnAt ?? 0);
  const askedAt = Math.max(0, ...timesOf(cards.filter((card) => !isQuiet(card))).filter(mayAlert));
  const loudAt = Math.max(askedAt, ...[...failedAt, s.finished?.loud ? s.finished.at : 0].filter(mayAlert));
  const at = Math.max(0, ...[...timesOf(cards), ...failedAt, s.finished?.at ?? 0].filter(fresh));
  return { at, askedAt, loudAt, failures, cards: cards.filter(({ postedAt = 0 }) => postedAt <= through) };
}

export function unreadThrough(state: AppState, s: BotState): number | null {
  const news = newsOf(state, s, Number.POSITIVE_INFINITY).at;
  const since = s.readAt ?? 0;
  if (!news && !s.items.some((item) => item.at > since && showsAsNew(item))) return null;
  return Math.max(news, s.items.at(-1)?.at ?? 0);
}

function botNotice(state: AppState, s: BotState, through: number): BotNotice | null {
  const { at, askedAt, loudAt, failures, cards } = newsOf(state, s, through);
  if (!at) return null;
  const botId = s.bot.id;
  const name = botName(s.bot);
  const since = s.readAt ?? 0;
  const said: Line[] = s.items.flatMap((item) =>
    item.kind === "bot" && !item.spoken && item.at > since && item.at <= at
      ? [{ from: "bot", text: item.privateToChat ? PRIVATE_MESSAGE : told(talkText(item)), at: item.at }]
      : [],
  );
  const failed = failures.map((run): Line => {
    const text = run.kind === "routine" ? `My routine "${run.title}" failed.` : "I hit a problem and couldn't finish.";
    return { from: "bot", text: `${text} Tap to see what happened.`, at: run.at };
  });
  const news = [...said, ...failed].sort((a, b) => a.at - b.at);
  const first = news[0]?.at ?? at;
  const before = s.items.findLast((item) => item.kind === "user" && item.at < first);
  const asked: Line[] =
    before?.kind === "user" && !before.privateToChat && before.text && !looksSecret(before.text)
      ? [{ from: "you", text: clip(before.text, 160), at: before.at }]
      : [];
  const newest = cards.at(-1);
  const leading = newest && questionOf(newest.card) ? openQuestions(state, botId)[0] : undefined;
  const card = cards.find(({ id }) => id === leading?.id) ?? newest;
  const others = cards
    .filter((other) => other !== card)
    .map(
      ({ card, postedAt = 0 }): Line => ({
        from: "bot",
        text: told(cardAsked(card)),
        at: postedAt,
      }),
    );
  const ask = card && askOf(card);
  const from = card?.fromThread ? `${threadAskLabel(card.fromThread.title, name)}.\n` : "";
  const still = card && reminderOf(card);
  const reminder: Line[] =
    still && card.remindedAt && card.remindedAt <= through
      ? [{ from: "bot", text: `${still} It's been an hour.`, at: card.remindedAt }]
      : [];
  const lines = [
    ...news.slice(-MOST_LINES),
    ...others,
    ...(ask ? [{ from: "bot" as const, text: from + ask.text, at: card.postedAt ?? at }] : []),
    ...reminder,
  ];
  const waiting = Boolean(card);
  const failure = failures.at(-1);
  const landsOn = card ? leading && card.id : failure?.itemId;
  return {
    botId,
    name,
    face: noticeFace(s.bot, waiting ? "need" : failure ? "error" : "finished"),
    at,
    loudAt,
    needsHim: waiting,
    short: waiting ? "needs you" : failure ? "ran into a problem" : "sent you a message",
    path: landsOn ? `/b/${botId}?item=${encodeURIComponent(landsOn)}` : `/b/${botId}`,
    ...(card && ask ? { ask: { itemId: card.id, text: ask.text, loudAt: askedAt } } : {}),
    lines: [...asked, ...lines],
    actions: ask?.actions ?? [],
    choices: ask?.choices ?? [],
    reply: (ask?.actions.length ?? 0) < 3,
    count: news.length + cards.length,
  };
}

const worksForHim = (s: BotState) =>
  s.turn &&
  !s.turn.stopped &&
  startedByHim(s.turn.origin ?? CHAT_ORIGIN) &&
  (liveList(s) || !s.items.some((item) => item.kind === "card" && !item.answer && needsHim(item.card)));

function liveNotice(state: AppState, now: number): LiveNotice | null {
  const jobs = Object.values(state.bots)
    .flatMap((s) => (worksForHim(s) && now - s.turn!.startedAt >= LIVE_AFTER_MS ? [{ s, at: s.turn!.startedAt }] : []))
    .sort((a, b) => a.at - b.at);
  const [first] = jobs;
  if (!first) return null;
  const doing = (s: BotState) => (activity(s, false) ?? "Working").replace(/…$/, "");
  const names = jobs.map(({ s }) => botName(s.bot));
  const alone = jobs.length === 1;
  const stops = jobs
    .slice(0, 3)
    .map(({ s }) => ({ label: alone ? "Stop" : `Stop ${botName(s.bot)}`, botId: s.bot.id }));
  return {
    title: alone ? `${names[0]} is working` : `${jobs.length} bots are working`,
    text: alone ? doing(first.s) : andList(names),
    lines: alone ? [] : jobs.map(({ s }) => `${botName(s.bot)}: ${doing(s)}`),
    chip: alone ? names[0]! : `${jobs.length} bots`,
    path: alone ? `/b/${first.s.bot.id}` : "/",
    startedAt: jobs.at(-1)!.at,
    since: first.at,
    stops,
    ...countedJobs(
      state,
      jobs.map(({ s }) => s),
      now,
      doing,
    ),
  };
}

function countedJobs(
  state: AppState,
  jobs: BotState[],
  now: number,
  doing: (s: BotState) => string,
): Pick<LiveNotice, "counted"> {
  if (!jobs.some(liveList)) return {};
  const [first] = jobs as [BotState];
  const list = liveList(first);
  if (jobs.length > 1 || !list) {
    const lines = jobs.map((s) => {
      const one = liveList(s);
      return `${botName(s.bot)}: ${one ? countLine(one, state.cards) : doing(s)}`;
    });
    return {
      counted: {
        title: `${jobs.length} bots are working`,
        text: andList(jobs.map((s) => botName(s.bot))),
        lines,
        chip: `${jobs.length} bots`,
      },
    };
  }
  const { done, total } = jobView(list, state.cards);
  return {
    counted: {
      title: `${list.title}: ${countLine(list, state.cards)}`,
      text: `${botName(first.bot)}: ${(nowLine(list, state.cards, now) || doing(first)).replace(/\.$/, "")}`,
      lines: [],
      chip: `${done.length} of ${total}`,
      done: done.length,
      total,
    },
  };
}

export function noticesOf(state: AppState, ledgerId: string, now: number, graceMs: number): NoticesMessage {
  const bots = Object.values(state.bots).flatMap((s) => botNotice(state, s, now - graceMs) ?? []);
  return {
    type: "notices",
    ledgerId,
    asOf: state.seq,
    takenAt: now,
    bots: bots.sort((a, b) => Number(b.needsHim) - Number(a.needsHim) || b.at - a.at),
    live: liveNotice(state, now),
  };
}

export type Banner = { tag: string; botId: string; itemId: string; at: number; title: string; body: string };

export function bannersOf({ bots }: NoticesMessage): Banner[] {
  return bots.flatMap(({ botId, name, short, ask }) =>
    ask?.loudAt
      ? [
          {
            tag: `${ask.itemId}:${ask.loudAt}`,
            botId,
            itemId: ask.itemId,
            at: ask.loudAt,
            title: `${name} ${short}`,
            body: clip(ask.text.split("\n")[0]!, 160),
          },
        ]
      : [],
  );
}

export function nextNoticeAt(state: AppState, now: number, graceMs: number): number {
  const times = Object.values(state.bots).flatMap((s) => {
    const news = newsOf(state, s, Number.POSITIVE_INFINITY).at;
    const list = liveList(s);
    const known = list && pace(list, state.cards);
    return [
      news && news + graceMs,
      worksForHim(s) ? s.turn!.startedAt + LIVE_AFTER_MS : 0,
      known ? known.until + 1 : 0,
    ];
  });
  const reminders = Object.values(state.cards).map((card) =>
    wantsReminder(card) ? (card.postedAt ?? 0) + REMIND_AFTER_MS : 0,
  );
  return Math.min(...[...times, ...reminders].filter((at) => at > now));
}

export function noticePush({ botId, name, short, loudAt, face, path }: BotNotice): Record<string, string> {
  return {
    chitti_kind: "notices",
    bot_id: botId,
    bot_name: name,
    short,
    loud_at: String(loudAt),
    path,
    face: JSON.stringify(face),
  };
}
