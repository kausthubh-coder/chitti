import { askKey, asksForTypedAnswer, supersededBy } from "@chitti/core/cards.logic";
import { pickedText } from "@chitti/core/chat.logic";
import { routineOf } from "@chitti/core/origin.logic";
import {
  type AppState,
  type BlockedCard,
  type Card,
  type CardClose,
  type CardState,
  type CardWaiter,
  type EventBody,
  HUMAN,
  type RunOrigin,
} from "@chitti/core/protocol";
import { askersOf, openQuestions, questionOf, sameQuestion, waitingOn, withNames } from "@chitti/core/questions.logic";
import { applyEvent } from "@chitti/core/state.logic";
import type { EventLog } from "../events/eventLog.ts";
import { THREAD_CALLER } from "../tools/gateway.ts";
import { toolOrigin } from "../tools/runContext.ts";
import { answerForModel } from "./answers.logic.ts";

type Close = Omit<CardClose, "commandId">;

export function postCard(log: EventLog, botId: string, id: string, card: Card, waiter: CardWaiter, at = Date.now()) {
  log.append(cardPosted(log.state(), botId, id, card, waiter, at));
}

export function postQuestion(log: EventLog, botId: string, id: string, card: Card, waiter: CardWaiter) {
  const state = log.state();
  const origin = toolOrigin(botId) ?? state.bots[botId]?.turn?.origin;
  joinOrPost(log, sameQuestion(state, botId, card, waiter, origin && routineOf(origin)), botId, id, card, waiter);
}

export function postStep(log: EventLog, botId: string, id: string, card: BlockedCard, waiter: CardWaiter) {
  const open = Object.values(log.state().cards).find(
    (other) =>
      other.botId === botId &&
      other.status === "open" &&
      other.card.type === "blocked" &&
      other.card.tab === card.tab &&
      other.card.target === card.target &&
      other.card.screen === card.screen &&
      waitingOn(other.waiter).length > 0,
  );
  joinOrPost(log, open ?? null, botId, id, card, waiter);
}

function joinOrPost(log: EventLog, open: CardState | null, botId: string, id: string, card: Card, waiter: CardWaiter) {
  if (!open) return postCard(log, botId, id, card, waiter);
  const [asker] = askersOf(waiter);
  log.append({
    type: "card.joined",
    botId,
    itemId: open.id,
    waiting: waitingOn(waiter),
    ...(asker ? { asker } : {}),
  });
}

function beside(state: AppState, botId: string, card: Card, waiter: CardWaiter, supersedes: string[]): CardWaiter {
  if (waiter.kind !== "message" || !questionOf(card)) return waiter;
  const waiting = supersedes.reduceRight(
    (names, id) => withNames(waitingOn(state.cards[id]!.waiter), names),
    waitingOn(waiter),
  );
  return {
    ...waiter,
    ...(waiting.length ? { waiting } : {}),
    ...(openQuestions(state, botId).length ? { quiet: true as const } : {}),
  };
}

export function cardPosted(
  state: AppState,
  botId: string,
  id: string,
  card: Card,
  waiter: CardWaiter,
  at = Date.now(),
): EventBody {
  const origin = toolOrigin(botId) ?? state.bots[botId]?.turn?.origin;
  if ((card.type === "approval" || card.type === "phone-access") && !card.origin && origin) card = { ...card, origin };
  const supersedes = supersededBy(state, botId, card, waiter);
  const fromThread = origin ? askingThread(state, origin) : undefined;
  const routineId = origin && routineOf(origin);
  return {
    type: "item.added",
    item: {
      kind: "card",
      id,
      botId,
      at,
      card,
      answer: null,
      waiter: beside(state, botId, card, waiter, supersedes),
      ...(fromThread ? { fromThread } : {}),
      ...(routineId ? { routineId } : {}),
      ...(waiter.kind === "tool" ? { waits: true } : {}),
      ...(supersedes.length ? { supersedes } : {}),
    },
  };
}

function askingThread(state: AppState, origin: RunOrigin) {
  if (origin.type !== "handoff" || !origin.fromBotId.startsWith(THREAD_CALLER)) return undefined;
  const id = origin.fromBotId.slice(THREAD_CALLER.length);
  const asked = Object.values(state.handoffs).findLast((h) => h.from === origin.fromBotId && h.thread);
  const title = state.t3Threads[id]?.title ?? asked?.thread?.title;
  return id && title ? { id, title } : undefined;
}

export function postDecided(
  log: EventLog,
  botId: string,
  id: string,
  card: Card,
  waiter: CardWaiter,
  close: Close,
  stillTrue: (state: AppState) => boolean,
) {
  const commandId = `${close.why}:${id}`;
  const at = Date.now();
  return log.commit(commandId, (state) => {
    if (!stillTrue(state)) throw new Error("This changed before it could go ahead.");
    const posted = cardPosted(state, botId, id, card, waiter, at);
    const shown = applyEvent(state, { ...posted, seq: state.seq + 1, at });
    return [posted, ...decideClose(shown, id, close, commandId)];
  });
}

export const assignmentLabel = (waiter: CardWaiter) =>
  askersOf(waiter)
    .map(({ worker, workId, revision = 0 }) => `[Assignment ${workId}, revision ${revision}, worker ${worker}] `)
    .join("");

export function answerTo({ id, routineId }: CardState) {
  return {
    answerId: `card:${id}`,
    ...(routineId ? { origin: { type: "card" as const, cardId: id, routineId } } : {}),
  };
}

export function routeClose(card: CardState, close: CardClose) {
  const answer = close.status === "answered" ? close.answer : undefined;
  if (!answer || close.by === "chitti") return { kind: "none" } as const;
  switch (card.waiter.kind) {
    case "tool":
    case "routine-webhook":
    case "none":
      return { kind: "none" } as const;
    case "phone":
      return close.via === "chitti"
        ? ({ kind: "none" } as const)
        : ({ kind: "phone", requestId: card.waiter.requestId, answer } as const);
    case "message": {
      if (card.waiter.runs) return { kind: "none" } as const;
      if (card.type === "phone-access")
        return close.via === "chitti"
          ? ({ kind: "none" } as const)
          : ({ kind: "phone", requestId: card.id, answer } as const);
      return {
        kind: "queue",
        text: assignmentLabel(card.waiter) + answerForModel(card.card, answer, waitingOn(card.waiter)),
      } as const;
    }
  }
}

export function decideClose(
  state: AppState,
  itemId: string,
  details: Close,
  commandId: string,
  said?: string,
): EventBody[] {
  const card = state.cards[itemId];
  if (card?.status !== "open") return [];
  const close = { ...details, commandId };
  const route =
    said === undefined
      ? routeClose(card, close)
      : ({ kind: "queue", text: assignmentLabel(card.waiter) + said } as const);
  const events: EventBody[] = [{ type: "card.closed", botId: card.botId, itemId, close }];
  if (route.kind === "queue") {
    const bot = state.bots[card.botId];
    events.push({
      type: "queue.changed",
      botId: card.botId,
      queue: [
        ...(bot?.queue ?? []),
        {
          text: route.text,
          itemId: null,
          images: [],
          ...answerTo(card),
        },
      ],
    });
  }
  return events;
}

export function decideCloses(
  state: AppState,
  cards: readonly CardState[],
  close: (card: CardState) => Close,
  commandId: string,
  at: number,
): EventBody[] {
  const events: EventBody[] = [];
  for (const card of cards) {
    for (const event of decideClose(state, card.id, close(card), commandId)) {
      events.push(event);
      state = applyEvent(state, { ...event, seq: state.seq + 1, at });
    }
  }
  return events;
}

export function closeCard(
  log: EventLog,
  itemId: string,
  close: Close,
  said?: string,
  commandId = `${close.why}:${itemId}`,
): { closed: boolean; card: CardState | null } {
  const result = log.commit(commandId, (state) => decideClose(state, itemId, close, commandId, said));
  return { closed: result.ok && result.events.length > 0, card: log.state().cards[itemId] ?? null };
}

export function closeWatchCards(log: EventLog, botId: string, turnId: string) {
  for (const card of Object.values(log.state().cards)) {
    if (card.status === "open" && card.type === "watch" && card.botId === botId && card.turnId === turnId)
      closeCard(log, card.id, { status: "withdrawn", why: "turn-ended", by: "chitti", via: "chitti" });
  }
}

export function restartCards(log: EventLog, goesOn: ReadonlySet<string> = new Set()) {
  const state = log.state();
  const now = Date.now();
  const over = Object.keys(state.takeOvers).filter((resource) => state.leases[resource]?.holder !== HUMAN);
  const takeOvers: EventBody[] = over.map((resource) => ({
    type: "takeover.ended",
    resource,
    how: "restart",
    heldMs: Math.max(0, now - state.takeOvers[resource]!.since),
  }));
  const stillAsks = ({ botId, card, waiter, heldBy }: CardState) =>
    goesOn.has(botId) && waiter.kind === "tool" && card.type === "blocked" && !card.box && !heldBy;
  const lost = Object.values(state.cards).filter(
    (card) =>
      card.status === "open" &&
      !stillAsks(card) &&
      (["tool", "routine-webhook"].includes(card.waiter.kind) ||
        (card.waiter.kind === "phone" && card.type === "approval") ||
        over.includes(card.heldBy ?? "")),
  );
  if (takeOvers.length || lost.length) {
    const id = `restart-cards:${state.seq}`;
    log.commit(id, (current) => [
      ...takeOvers,
      ...decideCloses(
        current,
        lost,
        () => ({ status: "withdrawn", why: "restart", by: "chitti", via: "chitti" }),
        id,
        now,
      ),
    ]);
  }

  for (const card of Object.values(log.state().cards)) {
    if (card.status === "open" && card.type === "watch" && !goesOn.has(card.botId))
      closeCard(log, card.id, { status: "withdrawn", why: "turn-ended", by: "chitti", via: "chitti" });
  }

  recoverLegacyCards(log);
}

function recoverLegacyCards(log: EventLog) {
  const state = log.state();
  for (const bot of Object.values(state.bots)) {
    const picks = new Set(
      bot.items.flatMap((item) =>
        item.kind === "card" && item.card.type === "question" && item.answer?.type === "option"
          ? [pickedText(item.card, item.answer.key)]
          : [],
      ),
    );
    const newer = new Map<string, string>();
    let typed = false;
    for (const item of [...bot.items].reverse()) {
      if (item.kind === "user" && !picks.has(item.text)) typed = true;
      if (item.kind !== "card" || item.waiter) continue;
      const card = state.cards[item.id];
      if (!card) continue;
      const key = askKey(card.card, card.waiter);
      const replacement = key ? newer.get(key) : undefined;
      if (key && !replacement) newer.set(key, item.id);
      if (card.status !== "open" || card.waiter.kind !== "message") continue;
      if (replacement) {
        closeCard(log, item.id, {
          status: "superseded",
          why: "newer-copy",
          by: "chitti",
          via: "chitti",
          supersededBy: replacement,
        });
      } else if (typed && asksForTypedAnswer(card.card)) {
        closeCard(log, item.id, { status: "answered", why: "typed", by: "you", via: "chitti" });
      }
    }
  }
}
