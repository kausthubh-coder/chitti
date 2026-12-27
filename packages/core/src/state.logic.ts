import { type BotStatus, botName, jobLine, nameOf, orderBots } from "./bots.logic.ts";
import { spokenItem } from "./call.logic.ts";
import { displayedAnswer, toolFor } from "./cards.logic.ts";
import { andList, handoffOpen, isTalk, needsHim, openHandoffs, talkText } from "./chat.logic.ts";
import { connectTitle } from "./connections.logic.ts";
import { cardAsSent } from "./emailEdit.logic.ts";
import { pendingHandoff } from "./handoffs.logic.ts";
import { listsAfter, liveList, rowLine } from "./jobList.logic.ts";
import { refreshEnded, refreshStarted, saved, shared, withoutBot, withoutRoutine } from "./livePages.logic.ts";
import { plainLine } from "./markdown.logic.ts";
import { routineThread, startedByHim } from "./origin.logic.ts";
import { phonePlugin } from "./phone.logic.ts";
import type {
  AppState,
  BotState,
  Card,
  CardAnswer,
  CardClose,
  CardState,
  CardWaiter,
  ChatItem,
  ChatItemOf,
  ChittiEvent,
  EventBody,
  FailedRun,
  Handoff,
  NoteHandoff,
} from "./protocol.ts";
import { browserResource, CHAT_ORIGIN } from "./protocol.ts";
import { askersOf, waitingOn, withNames } from "./questions.logic.ts";
import { loginKey, sameScope } from "./rules.logic.ts";
import {
  alreadySeen,
  keepRoutines,
  wantsSignal,
  withSeen,
  withSignalMatched,
  withSignalsRan,
  withSignalsReturned,
} from "./signals.logic.ts";

export const emptyState = (): AppState => ({
  seq: 0,
  bots: {},
  memory: {},
  routines: {},
  failedRuns: {},
  leases: {},
  cards: {},
  takeOvers: {},
  rules: {},
  loginAccess: {},
  signUps: {},
  sitesOff: {},
  activity: [],
  accountHealth: {},
  accountLabels: {},
  devices: {},
  plugins: {},
  handoffs: {},
  t3Threads: {},
  signalsSeen: [],
  signalHorizons: {},
});

export const ACTIVITY_KEPT = 500;

export const ITEMS_KEPT = 300;
const RECENT_CALLS = 12;

function keepItems(items: ChatItem[]) {
  let excess = items.length - ITEMS_KEPT;
  if (excess <= 0) return items;
  const calls = new Set(
    items
      .filter((i) => i.kind === "call" && (i.status === "ringing" || i.lines.length || i.done.length))
      .slice(-RECENT_CALLS),
  );
  return items.filter((item) => {
    if (!excess || calls.has(item)) return true;
    excess--;
    return false;
  });
}

function appendChatItem(s: BotState, item: ChatItem): BotState {
  const items = keepItems([...s.items.filter((i) => i.id !== item.id), item]);
  if (s.call?.status === "live" && !s.call.opening && !items.some((i) => i.id === s.call!.id)) {
    const opening = s.items.find((i) => i.kind === "call" && i.id === s.call!.id);
    if (opening?.kind === "call") return { ...s, items, call: { ...s.call, opening } };
  }
  return { ...s, items };
}

export function applyEvent(state: AppState, event: ChittiEvent): AppState {
  if (event.seq <= state.seq) return state;
  const next = { ...state, seq: event.seq };
  switch (event.type) {
    case "fact.added":
    case "fact.updated":
    case "fact.removed":
      return next;
    case "memory.learned": {
      const kept = (state.memory[event.scope] ?? []).filter(
        (entry) => entry.id !== event.entry.id && !event.replaces?.includes(entry.id),
      );
      return { ...next, memory: { ...state.memory, [event.scope]: [...kept, event.entry] } };
    }
    case "memory.dropped":
      return {
        ...next,
        memory: {
          ...state.memory,
          [event.scope]: (state.memory[event.scope] ?? []).filter((entry) => !event.ids.includes(entry.id)),
        },
      };
    case "webhook.received":
    case "routine.run.causes":
    case "routine.run.step":
      return next;
    case "routine.run.started": {
      if (!state.routines[event.routineId]) return next;
      const { id, routineId, botId, title } = event;
      return {
        ...next,
        activeRoutineRuns: { ...state.activeRoutineRuns, [id]: { routineId, botId, title } },
        ...refreshStarted(state, routineId, id),
      };
    }
    case "routine.run.ended": {
      const run = state.activeRoutineRuns?.[event.id];
      if (!run) return next;
      const ended = {
        ...next,
        activeRoutineRuns: without(state.activeRoutineRuns ?? {}, event.id),
        ...refreshEnded(state, event),
      };
      if (event.status === "done")
        return clearFailedRuns(ended, (failure) => failure.kind === "routine" && failure.routineId === run.routineId);
      if (event.status !== "failed") return ended;
      return withFailedRun(ended, {
        ...run,
        id: event.id,
        kind: "routine",
        at: event.at,
        reason: event.reason,
        itemId: event.failure?.itemId,
      });
    }
    case "run.dismissed":
      return { ...next, failedRuns: without(state.failedRuns ?? {}, event.runId) };
    case "routine.added":
      return { ...next, routines: { ...state.routines, [event.routine.id]: event.routine } };
    case "routine.upcoming": {
      const r = state.routines[event.routineId];
      return r ? { ...next, routines: { ...state.routines, [r.id]: { ...r, upcoming: event.upcoming } } } : next;
    }
    case "routine.updated": {
      const r = state.routines[event.routineId];
      if (!r) return next;
      const updated = { ...next, routines: { ...state.routines, [r.id]: { ...r, ...event.patch } } };
      const s = state.bots[r.botId];
      const edited =
        event.patch.schedule && s?.signals
          ? {
              ...updated,
              bots: {
                ...updated.bots,
                [s.bot.id]: {
                  ...s,
                  signals: keepRoutines(s.signals, (id, signal) => id !== r.id || signal.source === "webhook"),
                },
              },
            }
          : updated;
      return withWatchablePending(edited);
    }
    case "routine.webhook.provisioning":
      return next;
    case "routine.webhook.set": {
      const r = state.routines[event.routineId];
      if (!r) return next;
      const updated = { ...next, routines: { ...state.routines, [r.id]: { ...r, webhook: event.webhook } } };
      return withWatchablePending(updated);
    }
    case "routine.removed": {
      const r = state.routines[event.routineId];
      const bot = r && next.bots[r.botId];
      const removed = clearFailedRuns(
        {
          ...next,
          ...(bot ? { bots: { ...next.bots, [bot.bot.id]: withoutThread(bot, routineThread(r.id)) } } : {}),
          routines: without(state.routines, event.routineId),
          activeRoutineRuns: Object.fromEntries(
            Object.entries(state.activeRoutineRuns ?? {}).filter(([, run]) => run.routineId !== event.routineId),
          ),
          ...withoutRoutine(state, event.routineId),
        },
        (failure) => failure.kind === "routine" && failure.routineId === event.routineId,
      );
      return r ? withWatchablePending(removed) : removed;
    }
    case "page.saved":
      return { ...next, ...saved(state, event.page) };
    case "page.shared":
      return { ...next, ...shared(state, event.pageId, event.share) };
    case "page.removed":
      return { ...next, pages: without(state.pages ?? {}, event.pageId) };
    case "signal.matched": {
      if (alreadySeen(state, event.signal)) return next;
      let bots = state.bots;
      for (const hit of event.hits) {
        const s = bots[hit.botId];
        if (!s) continue;
        const pending = { signal: event.signal, routineIds: hit.routineIds, matchedAt: event.at };
        bots = { ...bots, [hit.botId]: { ...s, signals: withSignalMatched(s.signals, pending) } };
      }
      return { ...next, bots, ...withSeen(state, event.signal) };
    }
    case "signals.discarded": {
      const s = state.bots[event.botId];
      if (!s?.signals) return next;
      const signals = keepRoutines(s.signals, (_, signal) => !event.signalIds.includes(signal.id));
      return { ...next, bots: { ...state.bots, [event.botId]: { ...s, signals } } };
    }
    case "signals.returned": {
      const s = state.bots[event.botId];
      if (!s) return next;
      return withWatchablePending({
        ...next,
        bots: {
          ...state.bots,
          [event.botId]: { ...s, signals: withSignalsReturned(s.signals, event) },
        },
      });
    }
    case "signals.ran": {
      const s = state.bots[event.botId];
      if (!s?.signals) return next;
      const ran = withSignalsRan(s.signals, event);
      const routines = { ...state.routines };
      for (const id of event.routineIds) {
        const r = routines[id];
        if (r) routines[id] = { ...r, lastRunAt: event.at };
      }
      return { ...next, routines, bots: { ...state.bots, [event.botId]: { ...s, signals: ran } } };
    }
    case "routine.ran": {
      const r = state.routines[event.routineId];
      if (!r) return next;
      const updated = { ...next, routines: { ...state.routines, [r.id]: { ...r, lastRunAt: event.at } } };
      const ran =
        event.source === "manual"
          ? clearFailedRuns(updated, (failure) => failure.kind === "routine" && failure.routineId === r.id)
          : updated;
      const s = ran.bots[r.botId];
      if (!s || event.source) return ran;
      return { ...ran, bots: { ...ran.bots, [r.botId]: { ...s, routineRan: { title: r.title, at: event.at } } } };
    }
    case "rule.saved": {
      const { rule } = event;
      if (rule.botId && !state.bots[rule.botId]) return next;
      const others = Object.fromEntries(Object.entries(state.rules).filter(([, saved]) => !sameScope(saved, rule)));
      return withWatchablePending({ ...next, rules: { ...without(others, rule.id), [rule.id]: rule } });
    }
    case "rule.removed":
      return withWatchablePending({ ...next, rules: without(state.rules, event.ruleId) });
    case "rule.used": {
      const rule = state.rules[event.ruleId];
      return rule ? { ...next, rules: { ...state.rules, [rule.id]: { ...rule, usedAt: event.at } } } : next;
    }
    case "login.access":
      return {
        ...next,
        loginAccess: { ...state.loginAccess, [loginKey(event.botId, event.login)]: event.access },
      };
    case "signUp.changed":
      return {
        ...next,
        signUps:
          event.state === "dropped"
            ? without(state.signUps, event.account)
            : { ...state.signUps, [event.account]: event.state },
      };
    case "site.signIn":
      return {
        ...next,
        sitesOff: event.on ? without(state.sitesOff, event.site) : { ...state.sitesOff, [event.site]: true },
      };
    case "subscriptions.changed":
      return { ...next, subscriptions: event.subscriptions };
    case "notifications.set":
      return {
        ...next,
        notificationsOff: !event.on,
        ...(event.on && state.notificationsOff ? { notificationsOnAt: event.at } : {}),
      };
    case "models.set":
      return { ...next, models: event.models };
    case "plugin.set":
      return { ...next, plugins: { ...state.plugins, [event.plugin]: event.on } };
    case "handoff.asked": {
      if (Object.hasOwn(state.handoffs, event.handoff.id)) return next;
      const h = {
        ...event.handoff,
        ...(!event.handoff.thread
          ? { fromSeq: state.bots[event.handoff.from]?.createdSeq, toSeq: state.bots[event.handoff.to]?.createdSeq }
          : {}),
        askedAt: event.at,
        answer: null,
        answeredAt: null,
        nudgedAt: null,
        closed: null,
        closedAt: null,
      };
      const asked = { ...next, handoffs: { ...state.handoffs, [h.id]: h } };
      const from = askerName(state, h);
      const to = nameOf(state, h.to);
      if (h.messageOnly)
        return withNote(
          withNote(asked, event, h.from, `Note to ${to}: ${gist(h.task)}`, {
            id: h.id,
            with: h.to,
            name: to,
            role: "asked",
            answered: false,
            messageOnly: true,
          }),
          event,
          h.to,
          `Note from ${from}: ${gist(h.task)}`,
          { id: h.id, with: h.from, name: from, role: "helped", answered: false, messageOnly: true },
        );
      return withNote(
        withNote(asked, event, h.from, `Asked ${to}: ${gist(h.task)}`, {
          id: h.id,
          with: h.to,
          name: to,
          role: "asked",
          answered: false,
        }),
        event,
        h.to,
        `${from} asked: ${gist(h.task)}`,
        { id: h.id, with: h.from, name: from, role: "helped", answered: false },
      );
    }
    case "handoff.answered": {
      const h = state.handoffs[event.handoffId];
      if (!h || !pendingHandoff(h)) return next;
      const answered = {
        ...next,
        handoffs: { ...state.handoffs, [h.id]: { ...h, answer: event.text, answeredAt: event.at } },
      };
      return finishHandoffNote(
        finishHandoffNote(answered, h.from, h.id, `${nameOf(state, h.to)} answered: ${gist(event.text)}`, {
          answered: true,
        }),
        h.to,
        h.id,
        `Answered ${askerName(state, h)}`,
        { answered: true },
      );
    }
    case "handoff.nudged": {
      const h = state.handoffs[event.handoffId];
      if (!h || !pendingHandoff(h)) return next;
      return { ...next, handoffs: { ...state.handoffs, [h.id]: { ...h, nudgedAt: event.at } } };
    }
    case "handoff.closed": {
      const h = state.handoffs[event.handoffId];
      if (!h || !pendingHandoff(h)) return next;
      const closed = {
        ...next,
        handoffs: { ...state.handoffs, [h.id]: { ...h, closed: event.reason, closedAt: event.at } },
      };
      return finishHandoffNote(
        finishHandoffNote(closed, h.from, h.id, `${nameOf(state, h.to)} didn't answer: ${gist(h.task)}`, {
          closed: event.reason,
        }),
        h.to,
        h.id,
        `Didn't answer ${askerName(state, h)}`,
        { closed: event.reason },
      );
    }
    case "t3.thread": {
      const tracked = { ...next, t3Threads: { ...state.t3Threads, [event.thread.id]: event.thread } };
      const s = state.bots[event.thread.botId];
      if (
        !s ||
        event.thread.watched === "all" ||
        s.items.some((item) => item.kind === "note" && item.t3Thread === event.thread.id)
      )
        return tracked;
      const card: ChatItem = {
        kind: "note",
        id: `note-${event.seq}`,
        botId: s.bot.id,
        at: event.at,
        text: `Following T3 thread "${event.thread.title}" in ${event.thread.project}`,
        t3Thread: event.thread.id,
      };
      return { ...tracked, bots: { ...tracked.bots, [s.bot.id]: appendChatItem(s, card) } };
    }
    case "t3.watch": {
      if (!state.bots[event.botId]) return next;
      const t3Watch = without(state.t3Watch ?? {}, event.botId);
      return { ...next, t3Watch: event.on ? { ...t3Watch, [event.botId]: { since: event.at } } : t3Watch };
    }
    case "device.registered":
      return { ...next, devices: { ...state.devices, [event.device.id]: event.device } };
    case "device.removed":
      return { ...next, devices: without(state.devices, event.deviceId) };
    case "tool.used":
      return { ...next, activity: [...state.activity, event.use].slice(-ACTIVITY_KEPT) };
    case "account.health": {
      const key = `${event.app}/${event.account}`;
      return {
        ...next,
        accountHealth: { ...state.accountHealth, [key]: event.record },
        reconnectNotices: event.reconnectNotified
          ? { ...state.reconnectNotices, [key]: true }
          : without(state.reconnectNotices ?? {}, key),
      };
    }
    case "account.named": {
      const key = `${event.app}/${event.account}`;
      return {
        ...next,
        accountLabels: event.label ? { ...state.accountLabels, [key]: event.label } : without(state.accountLabels, key),
      };
    }
    case "account.removed": {
      const key = `${event.app}/${event.account}`;
      return {
        ...next,
        accountHealth: without(state.accountHealth, key),
        accountLabels: without(state.accountLabels, key),
        reconnectNotices: without(state.reconnectNotices ?? {}, key),
      };
    }
    case "item.added": {
      const item = event.item;
      const bot = state.bots[item.botId];
      if (!bot) return next;
      let posted = { ...next, bots: { ...state.bots, [item.botId]: reduceBot(bot, event) } };
      if (
        item.kind !== "card" ||
        (!needsHim(item.card) && item.card.type !== "watch" && item.card.type !== "webhook-secret")
      )
        return posted;
      const cards = state.cards ?? {};
      const prior = cards[item.id];
      if (prior) return prior.close ? withCardDisplay(posted, prior, prior.close) : posted;
      const close = item.answer ? answeredInOldLog(item.answer, true) : null;
      const card: CardState = {
        id: item.id,
        botId: item.botId,
        type: item.card.type,
        card: item.card,
        postedSeq: event.seq,
        postedAt: item.at,
        ...(item.fromThread ? { fromThread: item.fromThread } : {}),
        ...(item.routineId ? { routineId: item.routineId } : {}),
        turnId: bot.turn?.id ?? null,
        waiter: item.waiter ?? legacyWaiter(item),
        heldBy: null,
        status: close?.status ?? "open",
        closedSeq: close ? event.seq : null,
        closedAt: close ? event.at : null,
        close,
      };
      posted = { ...posted, cards: { ...cards, [item.id]: card } };
      for (const id of item.supersedes ?? []) {
        const older = posted.cards[id];
        if (older?.botId !== item.botId || id === item.id) continue;
        posted = withCardClose(posted, older, event, {
          status: "superseded",
          why: "newer-copy",
          by: "chitti",
          via: "chitti",
          supersededBy: item.id,
          commandId: null,
        });
        if (older.editing) posted.cards[item.id] = { ...posted.cards[item.id]!, editing: true };
      }
      return posted;
    }
    case "screen.reviewEnded":
      return endReviews(next, event, event.itemIds);
    case "card.answered":
    case "card.closed": {
      const card = state.cards?.[event.itemId];
      if (!card || card.botId !== event.botId) return next;
      const close = event.type === "card.closed" ? event.close : answeredInOldLog(event.answer);
      return withCardClose(next, card, event, close);
    }
    case "card.failed": {
      const saved = state.cards[event.itemId];
      const bot = state.bots[event.botId];
      if (!bot || saved?.botId !== event.botId || saved.card.type !== "approval") return next;
      const by = saved.card.allowedBy;
      if (!by || !("message" in by)) return next;
      const card = { ...saved.card, allowedBy: { ...by, failed: true as const } };
      return {
        ...next,
        cards: { ...state.cards, [saved.id]: { ...saved, card } },
        bots: {
          ...state.bots,
          [event.botId]: mapItem(bot, saved.id, (item) => (item.kind === "card" ? { ...item, card } : item)),
        },
      };
    }
    case "card.editing": {
      const card = state.cards[event.itemId];
      if (card?.botId !== event.botId || card.status !== "open") return next;
      const { editing: _, ...rest } = card;
      return { ...next, cards: { ...state.cards, [card.id]: event.on ? { ...rest, editing: true } : rest } };
    }
    case "card.joined": {
      const card = state.cards[event.itemId];
      if (card?.botId !== event.botId || card.status !== "open" || card.waiter.kind !== "message") return next;
      const { asker } = event;
      const isNew = asker && !askersOf(card.waiter).some(({ workId }) => workId === asker.workId);
      const waiter = {
        ...card.waiter,
        waiting: withNames(waitingOn(card.waiter), event.waiting),
        ...(isNew ? { also: [...(card.waiter.also ?? []), asker] } : {}),
      };
      const bot = state.bots[event.botId];
      return {
        ...next,
        cards: { ...state.cards, [card.id]: { ...card, waiter } },
        bots: bot
          ? {
              ...state.bots,
              [event.botId]: mapItem(bot, card.id, (item) => (item.kind === "card" ? { ...item, waiter } : item)),
            }
          : state.bots,
      };
    }
    case "card.login": {
      const card = state.cards[event.itemId];
      if (card?.botId !== event.botId || card.card.type !== "login-permission") return next;
      return {
        ...next,
        cards: { ...state.cards, [card.id]: { ...card, card: { ...card.card, itemId: event.login } } },
      };
    }
    case "card.reminded": {
      const card = state.cards[event.itemId];
      if (!card || card.botId !== event.botId || card.remindedAt !== undefined) return next;
      return { ...next, cards: { ...state.cards, [card.id]: { ...card, remindedAt: event.remindedAt } } };
    }
    case "takeover.started": {
      const cards = { ...state.cards };
      for (const id of event.cards) {
        const card = cards[id];
        if (card?.status === "open") cards[id] = { ...card, heldBy: event.resource };
      }
      return {
        ...next,
        cards,
        takeOvers: {
          ...state.takeOvers,
          [event.resource]: {
            seq: event.seq,
            epoch: event.epoch,
            since: event.at,
            botIds: event.botIds,
            cards: event.cards,
          },
        },
      };
    }
    case "takeover.ended": {
      const takeOver = state.takeOvers?.[event.resource];
      if (!takeOver) return next;
      const cards = { ...state.cards };
      for (const id of takeOver.cards) {
        const card = cards[id];
        if (card?.heldBy === event.resource) cards[id] = { ...card, heldBy: null };
      }
      return { ...next, cards, takeOvers: without(state.takeOvers, event.resource) };
    }
    case "lease.changed":
      return {
        ...next,
        leases: event.holder
          ? { ...state.leases, [event.resource]: { holder: event.holder, since: event.at, epoch: event.epoch } }
          : without(state.leases, event.resource),
      };
    case "bot.created":
      return {
        ...next,
        bots: {
          ...state.bots,
          [event.bot.id]: {
            bot: { ...event.bot, skills: event.bot.skills ?? [] },
            createdSeq: event.seq,
            items: [],
            turn: null,
            harness: null,
            sessions: {},
          },
        },
      };
    case "bot.deleted": {
      const bots = without(state.bots, event.botId);
      const resource = browserResource(event.botId);
      for (const [id, reader] of Object.entries(bots)) {
        const queue = reader.queue?.filter((m) => m.origin?.type !== "handoff" || m.origin.fromBotId !== event.botId);
        if (queue && queue.length !== reader.queue?.length) bots[id] = { ...reader, queue };
        if (reader.bot.handoffFrom?.includes(event.botId)) {
          bots[id] = {
            ...bots[id]!,
            bot: { ...reader.bot, handoffFrom: reader.bot.handoffFrom.filter((source) => source !== event.botId) },
          };
        }
      }
      return clearFailedRuns(
        {
          ...next,
          bots,
          leases: without(state.leases, resource),
          takeOvers: without(state.takeOvers, resource),
          rules: Object.fromEntries(Object.entries(state.rules).filter(([, rule]) => rule.botId !== event.botId)),
          loginAccess: Object.fromEntries(
            Object.entries(state.loginAccess).filter(([key]) => !key.startsWith(loginKey(event.botId, ""))),
          ),
          t3Threads: Object.fromEntries(
            Object.entries(state.t3Threads ?? {}).filter(([, thread]) => thread.botId !== event.botId),
          ),
          ...(state.t3Watch ? { t3Watch: without(state.t3Watch, event.botId) } : {}),
          cards: Object.fromEntries(Object.entries(state.cards ?? {}).filter(([, card]) => card.botId !== event.botId)),
          memory: without(state.memory, event.botId),
          routines: Object.fromEntries(Object.entries(state.routines).filter(([, r]) => r.botId !== event.botId)),
          activeRoutineRuns: Object.fromEntries(
            Object.entries(state.activeRoutineRuns ?? {}).filter(([, run]) => run.botId !== event.botId),
          ),
          ...withoutBot(state, event.botId),
        },
        (failure) => failure.botId === event.botId,
      );
    }
    case "bot.updated": {
      const s = state.bots[event.botId];
      if (!s) return next;
      const updated = { ...next, bots: { ...state.bots, [event.botId]: reduceBot(s, event) } };
      return event.patch.apps ? withWatchablePending(updated) : updated;
    }
    case "turn.ended": {
      const bot = state.bots[event.botId];
      if (bot?.turn?.id !== event.turnId) return next;
      const ended = { ...next, bots: { ...state.bots, [event.botId]: reduceBot(bot, event) } };
      if (event.status === "completed" && !event.ranRoutine)
        return clearFailedRuns(ended, (failure) => failure.kind === "turn" && failure.botId === event.botId);
      const run = event.failedRun === undefined ? failedTurnRun(state, event) : event.failedRun;
      if (!run) return ended;
      return withFailedRun(ended, {
        id: `turn:${event.turnId}`,
        kind: "turn",
        botId: event.botId,
        at: event.at,
        itemId: run.itemId,
        reason: run.reason,
      });
    }
    case "work.updated":
    case "work.stopping":
    case "work.ended": {
      const bot = state.bots[event.botId];
      const work = bot?.works?.find((work) => work.id === event.workId);
      if (!work || !bot) return next;
      if (event.type === "work.stopping" && (work.revision ?? 0) !== event.revision) return next;
      let ended = { ...next, bots: { ...state.bots, [event.botId]: reduceBot(bot, event) } };
      if (event.type !== "work.ended" || event.status !== "completed") {
        const ids = Object.values(state.cards)
          .filter(
            ({ waiter, botId, card, reviewEnded }) =>
              botId === event.botId &&
              !reviewEnded &&
              card.type === "approval" &&
              (card.site || card.execution?.review) &&
              waiter.kind === "message" &&
              waiter.workId === work.id &&
              (waiter.revision ?? 0) === (work.revision ?? 0),
          )
          .map((item) => item.id);
        if (ids.length) ended = endReviews(ended, event, ids);
      }
      if (event.type !== "work.ended") return ended;
      if (event.status === "completed")
        return clearFailedRuns(
          ended,
          (failure) => failure.kind === "work" && failure.botId === event.botId && failure.title === work.task,
        );
      if (event.status !== "failed" || !event.failure) return ended;
      return withFailedRun(ended, {
        id: `work:${event.workId}`,
        kind: "work",
        botId: event.botId,
        title: work.task,
        at: event.at,
        itemId: event.failure.itemId,
        reason: "The bot couldn't finish this task.",
      });
    }
    default: {
      const botId = event.botId;
      const current = state.bots[botId];
      if (!current) return next;
      return { ...next, bots: { ...state.bots, [botId]: reduceBot(current, event) } };
    }
  }
}

type TurnEnded = Extract<EventBody, { type: "turn.ended" }>;

export function failedTurnRun(state: AppState, event: TurnEnded): { itemId?: string; reason: string } | null {
  const bot = state.bots[event.botId];
  if (!bot?.turn || bot.turn.id !== event.turnId) return null;
  if (event.status !== "failed" || (event.ranRoutine && !event.failure)) return null;
  const itemId = event.failure?.itemId;
  const startedAt = bot.turn.startedAt;
  const item = itemId
    ? bot.items.find((item) => item.id === itemId)
    : bot.items.findLast((item) => item.kind === "error" && item.at >= startedAt);
  if (
    !itemId &&
    (item?.kind !== "error" ||
      bot.turn.stopped ||
      Object.values(state.failedRuns ?? {}).some(
        (run) => run.kind === "routine" && run.botId === event.botId && run.at >= startedAt,
      ))
  )
    return null;
  const found = itemId ?? item?.id;
  return {
    ...(found ? { itemId: found } : {}),
    reason: item?.kind === "error" ? item.text : "The bot couldn't finish this turn.",
  };
}

export function withTurnOutcome(state: AppState, body: EventBody): EventBody {
  if (body.type !== "turn.ended" || body.status !== "failed" || body.failedRun !== undefined) return body;
  return { ...body, failedRun: failedTurnRun(state, body) };
}

function withFailedRun(state: AppState, run: FailedRun): AppState {
  return { ...state, failedRuns: { ...state.failedRuns, [run.id]: run } };
}

function clearFailedRuns(state: AppState, handled: (run: FailedRun) => boolean): AppState {
  const open = Object.entries(state.failedRuns ?? {});
  const keeping = open.filter(([, run]) => !handled(run));
  return keeping.length === open.length ? state : { ...state, failedRuns: Object.fromEntries(keeping) };
}

const gist = (text: string) => {
  const line = plainLine(text);
  return line.length > 140 ? `${line.slice(0, 139)}…` : line;
};

export const RESET_LINE = "New conversation";

const askerName = (state: AppState, h: Pick<Handoff, "from" | "thread">) =>
  h.thread ? `${h.thread.project} thread` : nameOf(state, h.from);

function withNote(state: AppState, event: ChittiEvent, botId: string, text: string, handoff?: NoteHandoff): AppState {
  const s = state.bots[botId];
  if (!s) return state;
  const note: ChatItem = {
    kind: "note",
    id: `note-${event.seq}`,
    botId,
    at: event.at,
    text,
    ...(handoff ? { handoff } : {}),
  };
  return { ...state, bots: { ...state.bots, [botId]: appendChatItem(s, note) } };
}

function finishHandoffNote(
  state: AppState,
  botId: string,
  handoffId: string,
  text: string,
  patch: Pick<NoteHandoff, "answered"> | Pick<NoteHandoff, "closed">,
): AppState {
  const s = state.bots[botId];
  if (!s) return state;
  const items = s.items.map((item) =>
    item.kind === "note" && item.handoff?.id === handoffId
      ? { ...item, text, handoff: { ...item.handoff, ...patch } }
      : item,
  );
  return { ...state, bots: { ...state.bots, [botId]: { ...s, items } } };
}

const RETIRED_NOTES = ["Remembered: ", "Updated memory: ", 'New routine "', 'Removed routine "', 'Ran routine "'];
const RETIRED_STEPS = [
  "Paused while you have ",
  "Waiting for ",
  "You signed in",
  "You entered the code",
  "You had the Mac for ",
  "You handled it on your side",
  "You let ",
  "You approved merging PR ",
];

function isRetired(item: ChatItem) {
  if (item.kind === "note") return RETIRED_NOTES.some((start) => item.text.startsWith(start));
  if (item.kind === "steps")
    return (
      item.steps.length > 0 &&
      item.steps.every((step) => step.kind === "you" && RETIRED_STEPS.some((start) => step.title.startsWith(start)))
    );
  return false;
}

function withWatchablePending(state: AppState): AppState {
  let bots = state.bots;
  for (const s of Object.values(state.bots)) {
    if (!s.signals?.pending.length) continue;
    const signals = keepRoutines(s.signals, (id, signal) => wantsSignal(state, s.bot.apps, state.routines[id], signal));
    bots = { ...bots, [s.bot.id]: { ...s, signals } };
  }
  return bots === state.bots ? state : { ...state, bots };
}

function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  const { [key]: _gone, ...rest } = record;
  return rest;
}

const CLOSED_CARD_RETENTION_MS = 7 * 24 * 60 * 60_000;

function legacyWaiter(item: ChatItemOf<"card">): CardWaiter {
  if (item.card.type === "watch") return { kind: "none" };
  if (item.waits || item.card.type === "blocked") return { kind: "tool", tool: toolFor(item.card), turnId: null };
  return { kind: "message" };
}

function answeredInOldLog(answer: CardAnswer, onPost = false): CardClose {
  if (!onPost && answer.type === "dismissed")
    return { status: "withdrawn", why: "legacy", by: "chitti", via: "chitti", answer, commandId: null };
  const why =
    !onPost && answer.type === "handled" ? (answer.how === "took-over" ? "took-over" : "elsewhere") : "answer";
  return { status: "answered", why, by: "you", via: why === "elsewhere" ? "chitti" : "web", answer, commandId: null };
}

function withCardDisplay(state: AppState, card: CardState, close: CardClose): AppState {
  const bot = state.bots[card.botId];
  if (!bot) return state;
  const answer = displayedAnswer(close);
  const { status, why, by, commandId } = close;
  const closed = card.closedAt === null ? undefined : { at: card.closedAt, status, why, by, commandId };
  return {
    ...state,
    bots: {
      ...state.bots,
      [card.botId]: mapItem(bot, card.id, (item) =>
        item.kind === "card"
          ? { ...item, card: cardAsSent(item.card, close.answer), answer, ...(closed ? { closed } : {}) }
          : item,
      ),
    },
  };
}

function endReviews(
  state: AppState,
  event: Extract<ChittiEvent, { type: "screen.reviewEnded" | "work.stopping" | "work.updated" | "work.ended" }>,
  ids: string[],
) {
  const bot = state.bots[event.botId];
  if (!bot) return state;
  const cards = { ...state.cards };
  const withdrawn = new Set<string>();
  const pending: CardState[] = [];
  for (const id of ids) {
    const card = cards[id];
    if (card?.botId !== event.botId || card.card.type !== "approval") continue;
    if (!card.card.site && !card.card.execution?.review) continue;
    cards[id] = { ...card, reviewEnded: true };
    withdrawn.add(`card:${id}`);
    if (card.status === "open") pending.push(cards[id]);
  }
  const queue = bot.queue?.filter((message) => !message.answerId || !withdrawn.has(message.answerId));
  let next = { ...state, cards, bots: { ...state.bots, [event.botId]: { ...bot, queue } } };
  for (const card of pending) {
    next = withCardClose(next, card, event, {
      status: "withdrawn",
      why: event.type === "work.updated" ? "cut-off" : "stopped",
      by: "chitti",
      via: "chitti",
      commandId: null,
    });
  }
  return next;
}

function withCardClose(state: AppState, card: CardState, event: ChittiEvent, close: CardClose): AppState {
  if (card.status !== "open") return state;
  const { editing: _, ...asked } = card;
  const cards = {
    ...state.cards,
    [card.id]: {
      ...asked,
      card: cardAsSent(card.card, close.answer),
      status: close.status,
      closedSeq: event.seq,
      closedAt: event.at,
      close,
    },
  };
  const cutoff = event.at - CLOSED_CARD_RETENTION_MS;
  for (const saved of Object.values(cards)) {
    if (saved.closedAt !== null && saved.closedAt <= cutoff) delete cards[saved.id];
  }
  const closed = withCardDisplay({ ...state, cards }, { ...card, closedAt: event.at }, close);
  const bot = closed.bots[card.botId];
  if (!bot || close.by !== "you") return closed;
  return { ...closed, bots: { ...closed.bots, [card.botId]: readTo(bot, card.postedAt ?? 0) } };
}

const readTo = (s: BotState, at: number): BotState => ((s.readAt ?? 0) < at ? { ...s, readAt: at } : s);

function callResult(s: BotState, event: Extract<ChittiEvent, { type: "turn.ended" | "work.ended" }>) {
  if (s.call?.status !== "live") return {};
  const work = event.type === "work.ended" ? s.works?.find((w) => w.id === event.workId) : undefined;
  const result = {
    turnId: s.turn?.id,
    id: event.type === "turn.ended" ? event.turnId : event.workId,
    at: event.at,
    status: s.turn?.stopped ? ("interrupted" as const) : event.status,
    assignment: work?.assignment,
  };
  return { call: { ...s.call, results: [result, ...(s.call.results ?? [])].slice(0, 12) } };
}

function finished(s: BotState, event: Extract<ChittiEvent, { type: "turn.ended" }>): Pick<BotState, "finished"> {
  if (!s.turn || s.turn.stopped || event.status !== "completed") return {};
  const { startedAt, origin } = s.turn;
  const mine = s.items.filter((item) => item.at >= startedAt);
  const said = mine.findLast((item) => item.kind === "bot" && !item.spoken);
  if (said?.kind !== "bot" || mine.some((item) => item.kind === "card" && !item.answer && needsHim(item.card)))
    return {};
  const asked = startedByHim(event.origin ?? origin ?? CHAT_ORIGIN) && !said.routine;
  return { finished: { at: said.at, loud: asked || s.bot.tellsWhenDone === true } };
}

function withoutThread(s: BotState, thread: string): BotState {
  const { threads, ...rest } = s;
  const { [thread]: _removed, ...others } = threads ?? {};
  return Object.keys(others).length ? { ...rest, threads: others } : rest;
}

function reduceBot(before: BotState, event: ChittiEvent): BotState {
  const lists = listsAfter(before.lists ?? [], event);
  const s = lists.length ? { ...before, lists } : before;
  switch (event.type) {
    case "bot.updated": {
      const { name, ...bot } = { ...s.bot, ...event.patch };
      if (event.patch.skills && bot.skillTitles)
        bot.skillTitles = bot.skillTitles.filter((v) => bot.skills.includes(v.name));
      return { ...s, bot: name ? { ...bot, name } : bot };
    }
    case "item.added": {
      if (isRetired(event.item)) return s;
      const routine = event.item.kind === "bot" ? s.routineRan : undefined;
      let item = event.item;
      if (item.kind === "steps") {
        const { at, by } = item;
        item = {
          ...item,
          steps: item.steps.map((step) => (by || step.kind !== "you" ? { ...step, at: step.at ?? at } : step)),
        };
      }
      if (routine && item.kind === "bot") item = { ...item, routine: routine.title };
      if (item.kind === "user") return appendChatItem(readTo(s, item.at), item);
      if (!routine) return appendChatItem(s, item);
      const { routineRan: _ran, ...rest } = s;
      return appendChatItem(rest, item);
    }
    case "chat.read":
      return { ...s, readAt: event.readAt };
    case "queue.changed": {
      const { queue: _queue, ...rest } = s;
      return event.queue.length ? { ...rest, queue: event.queue } : rest;
    }
    case "manager.notice": {
      const { managerNotice: _notice, ...rest } = s;
      if (!event.shown) return rest;
      const itemId = event.itemId ?? s.items.findLast((item) => item.kind === "bot" && item.harness === null)?.id;
      if (!itemId) return rest;
      const next = { ...rest, managerNotice: itemId };
      const text = event.text;
      return text === undefined
        ? next
        : mapItem(next, itemId, (item) => (item.kind === "bot" ? { ...item, text } : item));
    }
    case "thread.changed": {
      const { [event.thread]: previous, ...others } = s.threads ?? {};
      const subscription = event.subscription ?? (event.thread.startsWith("opus") ? "claude" : "codex");
      const { [subscription]: _session, ...elsewhere } = previous?.sessions ?? {};
      const sessions = event.session === null ? elsewhere : { ...elsewhere, [subscription]: event.session };
      const threads = Object.keys(sessions).length ? { ...others, [event.thread]: { subscription, sessions } } : others;
      const { threads: _threads, ...rest } = s;
      return Object.keys(threads).length ? { ...rest, threads } : rest;
    }
    case "chat.reset": {
      const {
        cutOff: _cutOff,
        stoppedJobs: _stoppedJobs,
        lists: _lists,
        recentWork: _recentWork,
        threads: _threads,
        reports: _reports,
        queue: _queue,
        ...rest
      } = s;
      const line: ChatItem = {
        kind: "note",
        id: `reset-${event.seq}`,
        botId: s.bot.id,
        at: event.at,
        text: RESET_LINE,
        reset: true,
      };
      return appendChatItem({ ...rest, sessions: {}, resetAt: event.at }, line);
    }
    case "cutoff.changed": {
      const { cutOff: _cutOff, ...rest } = s;
      return event.tasks.length ? { ...rest, cutOff: event.tasks } : rest;
    }
    case "jobs.stopped": {
      const { stoppedJobs: _stoppedJobs, ...rest } = s;
      return event.jobs.length ? { ...rest, stoppedJobs: event.jobs } : rest;
    }
    case "reports.changed": {
      const { reports: _reports, ...rest } = s;
      return event.reports.length ? { ...rest, reports: event.reports } : rest;
    }
    case "steps.updated":
      return mapItem(s, event.itemId, (item) =>
        item.kind === "steps"
          ? {
              ...item,
              steps: event.steps.map((step, index) => ({ ...step, at: step.at ?? item.steps[index]?.at ?? event.at })),
              open: event.open,
            }
          : item,
      );
    case "reaction.set":
      return mapItem(s, event.itemId, (i) =>
        i.kind === "user" || i.kind === "bot"
          ? {
              ...i,
              reactions: [
                ...(i.reactions ?? []).filter((r) => r.by !== event.by),
                ...(event.emoji ? [{ by: event.by, emoji: event.emoji, at: event.at }] : []),
              ],
            }
          : i,
      );
    case "turn.started":
      return {
        ...s,
        turn: {
          id: event.turnId,
          origin: event.origin ?? CHAT_ORIGIN,
          harness: event.harness,
          subscription: event.subscription ?? event.harness,
          startedAt: s.turn?.id === event.turnId ? s.turn.startedAt : event.at,
        },
        harness: event.harness,
        subscription: event.subscription ?? event.harness,
        heardAt: event.at,
      };
    case "turn.ended": {
      if (s.turn?.id !== event.turnId) return s;
      const subscription = s.turn.subscription ?? s.turn.harness;
      const session = s.sessions[subscription];
      const { routineRan, ...rest } = s;
      const keepRoutine = routineRan && routineRan.at > s.turn.startedAt ? { routineRan } : {};
      return {
        ...rest,
        ...keepRoutine,
        ...finished(s, event),
        turn: null,
        ...callResult(s, event),
        sessions: session ? { ...s.sessions, [subscription]: { ...session, lastTurnAt: event.at } } : s.sessions,
      };
    }
    case "turn.stopped":
      return s.turn?.id === event.turnId ? { ...s, turn: { ...s.turn, stopped: true } } : s;
    case "session.started":
      return {
        ...s,
        sessions: {
          ...s.sessions,
          [event.subscription ?? event.harness]: {
            session: event.session,
            ...(event.voice ? { voice: true as const } : {}),
            startedAt: event.at,
            lastTurnAt: event.at,
            usedTokens: 0,
            windowTokens: null,
          },
        },
      };
    case "session.usage": {
      const subscription = event.subscription ?? event.harness;
      const session = s.sessions[subscription];
      if (!session) return s;
      return {
        ...s,
        sessions: {
          ...s.sessions,
          [subscription]: { ...session, usedTokens: event.usedTokens, windowTokens: event.windowTokens },
        },
      };
    }
    case "meeting.changed":
      return { ...s, meeting: event.meeting };
    case "call.started": {
      const item: ChatItem = {
        kind: "call",
        id: event.callId,
        botId: s.bot.id,
        at: event.at,
        from: event.from,
        reason: event.reason,
        ...(event.assistant ? { assistant: true as const } : {}),
        status: "ringing",
        answeredAt: null,
        endedAt: null,
        endedSeq: null,
        lines: [],
        done: [],
      };
      return {
        ...s,
        items: keepItems([...s.items, item]),
        call: { id: event.callId, status: "ringing", at: event.at },
      };
    }
    case "call.answered":
      return {
        ...mapCall(s, event.callId, (c) => ({ ...c, status: "live", answeredAt: event.at })),
        call: s.call?.id === event.callId ? { ...s.call, status: "live" } : s.call,
      };
    case "call.said": {
      const line = {
        role: event.role,
        text: event.text,
        at: event.at,
        ...(event.typed ? { typed: true as const } : {}),
        ...(event.tells ? { tells: event.tells } : {}),
      };
      const said = mapCall(s, event.callId, (c) => ({ ...c, lines: [...c.lines, line] }));
      const call = said.items.find((i) => i.id === event.callId);
      if (call?.kind !== "call" || !call.assistant || event.typed) return said;
      return { ...said, items: keepItems([...said.items, spokenItem(call, call.lines.length - 1, line)]) };
    }
    case "call.did":
      return mapCall(s, event.callId, (c) => ({ ...c, done: [...c.done, event.text] }));
    case "call.summary":
      return mapCall(s, event.callId, (c) => ({ ...c, summary: event.summary }));
    case "call.ended": {
      const ended = mapCall(s, event.callId, (c) => ({
        ...c,
        status: event.status,
        endedAt: event.at,
        endedSeq: event.seq,
      }));
      const record = ended.items.find((i) => i.id === event.callId);
      if (record?.kind === "call" && record.assistant && !record.lines.some((l) => !l.typed && l.role === "you")) {
        const ids = new Set(record.lines.map((line, index) => spokenItem(record, index, line).id));
        ended.items = ended.items.filter((i) => i !== record && !ids.has(i.id));
      }
      return { ...ended, call: s.call?.id === event.callId ? null : s.call };
    }
    case "work.started":
      return {
        ...s,
        works: [
          ...(s.works ?? []),
          {
            id: event.workId,
            task: event.task,
            assignment: { worker: event.worker, label: event.label },
            label: (event.label ?? event.task.trim().split(/\s+/).slice(0, 3).join(" "))
              .replace(/\s+/g, " ")
              .slice(0, 48)
              .trim(),
            worker: event.worker ?? "sol",
            harness: event.harness ?? "codex",
            startedAt: event.at,
          },
        ],
      };
    case "work.stopping":
      return {
        ...s,
        works: s.works?.map((w) =>
          w.id === event.workId && (w.revision ?? 0) === event.revision ? { ...w, stopping: true } : w,
        ),
      };
    case "work.updated":
      return {
        ...s,
        works: s.works?.map((w) =>
          w.id === event.workId
            ? { ...w, task: `${w.task}\nUpdate: ${event.update}`, revision: (w.revision ?? 0) + 1 }
            : w,
        ),
      };
    case "work.ended": {
      const work = s.works?.find((w) => w.id === event.workId);
      if (!work) return s;
      const completed = {
        ...work,
        status: event.status,
        report: event.report,
        ...(event.error ? { error: event.error } : {}),
      };
      return {
        ...s,
        ...callResult(s, event),
        works: s.works?.filter((w) => w.id !== event.workId),
        recentWork: [...(s.recentWork ?? []), completed].slice(-8),
      };
    }
    default:
      return s;
  }
}

function mapItem(s: BotState, id: string, f: (i: ChatItem) => ChatItem): BotState {
  return { ...s, items: s.items.map((i) => (i.id === id ? f(i) : i)) };
}

function mapCall(s: BotState, id: string, f: (c: ChatItemOf<"call">) => ChatItemOf<"call">): BotState {
  const opening = s.call?.opening;
  if (opening?.id === id && !s.items.some((i) => i.id === id))
    return { ...s, items: keepItems([...s.items, f(opening)]) };
  return mapItem(s, id, (i) => (i.kind === "call" ? f(i) : i));
}

export type BotSummary = {
  id: string;
  name: string;
  status: BotStatus;
  line: string;
  statusAt: number;
};

export function openCard(s: BotState) {
  for (let i = s.items.length - 1; i >= 0; i--) {
    const item = s.items[i]!;
    if (item.kind === "card" && item.answer === null && needsHim(item.card)) return item;
  }
  return null;
}

export function summarize(s: BotState, card = openCard(s)): BotSummary {
  if (s.call?.status === "live") {
    const live = s.items.find((i) => i.id === s.call?.id);
    const line = live?.kind === "call" && live.assistant ? "Talking with you" : "On a call";
    return { id: s.bot.id, name: botName(s.bot), status: "work", line, statusAt: s.call.at };
  }
  if (s.call?.status === "ringing") {
    const item = s.items.find((i) => i.id === s.call?.id);
    if (item?.kind === "call" && item.from === "bot")
      return {
        id: s.bot.id,
        name: botName(s.bot),
        status: "need",
        line: item.reason ? `Calling you: ${item.reason}` : "Calling you",
        statusAt: s.call.at,
      };
  }
  if (card) return { id: s.bot.id, name: botName(s.bot), status: "need", line: cardLine(card.card), statusAt: card.at };
  const last = [...s.items].reverse().find((i) => i.kind === "bot" || i.kind === "steps" || i.kind === "error");
  if (s.turn) {
    const helping = openHandoffs(s, "helped");
    const watching = s.items.at(-1);
    const list = liveList(s);
    const line = list
      ? rowLine(list)
      : watching?.kind === "card" && watching.card.type === "watch" && !watching.answer
        ? watching.card.note
        : last?.kind === "steps" && last.at >= s.turn.startedAt
          ? `${last.steps.at(-1)?.title ?? "Working"}…`
          : last?.kind === "bot" && last.at >= s.turn.startedAt
            ? talkText(last)
            : helping.length
              ? `Helping ${andList(helping)}…`
              : "Working…";
    return { id: s.bot.id, name: botName(s.bot), status: "work", line: firstLine(line), statusAt: s.turn.startedAt };
  }
  if (s.works?.length) {
    const [work] = s.works;
    return {
      id: s.bot.id,
      name: botName(s.bot),
      status: "work",
      line:
        s.works.length === 1
          ? work!.stopping
            ? "Stopping helper…"
            : (work!.label ?? "Working…")
          : `${s.works.length} helpers working…`,
      statusAt: work!.startedAt,
    };
  }
  const asking = openHandoffs(s, "asked");
  if (asking.length) {
    const asked = s.items.findLast((i) => i.kind === "note" && i.handoff?.role === "asked" && handoffOpen(i.handoff));
    return {
      id: s.bot.id,
      name: botName(s.bot),
      status: "work",
      line: `Talking to ${andList(asking)}…`,
      statusAt: asked?.at ?? s.bot.createdAt,
    };
  }
  const said = [...s.items].reverse().find((i) => i.kind === "bot" || i.kind === "error" || i.kind === "user");
  const picked = said?.kind === "user" && said.notHisWords;
  const line = picked
    ? said.text.replace(/^[A-E]\. /, "")
    : isTalk(said)
      ? talkText(said)
      : said && "text" in said
        ? said.text
        : jobLine(s.bot.job);
  return {
    id: s.bot.id,
    name: botName(s.bot),
    status: "done",
    line: firstLine(line),
    statusAt: said?.at ?? s.bot.createdAt,
  };
}

function botRow(s: BotState) {
  const card = openCard(s);
  return { ...summarize(s, card), state: s, card: s.call?.status === "ringing" ? null : card };
}

const madeRows = new WeakMap<BotState, ReturnType<typeof botRow>>();

function rowOf(s: BotState) {
  const row = madeRows.get(s) ?? botRow(s);
  madeRows.set(s, row);
  return row;
}

export function botRows(state: AppState) {
  return orderBots(Object.values(state.bots).map(rowOf));
}

export type BotRow = ReturnType<typeof botRows>[number];

export function cardLine(card: Card): string {
  if (card.type === "question") return card.prompt;
  if (card.type === "approval") return card.title;
  if (card.type === "dynamic") return card.title;
  if (card.type === "connect") return connectTitle(card);
  if (card.type === "blocked") return card.box ? card.reason : `${card.reason} Tap to take over.`;
  if (card.type === "login-permission" && card.saved) return `Which card for ${card.host}?`;
  if (card.type === "login-permission")
    return card.choices ? `Which login for ${card.host}?` : `Use your ${card.site} login?`;
  if (card.type === "phone-access") return `Use ${phonePlugin(card.plugin)?.name ?? card.plugin} on your phone?`;
  if (card.type === "webhook-secret") return "Webhook setup";
  return card.note;
}

function firstLine(text: string) {
  return plainLine(text).slice(0, 140);
}
