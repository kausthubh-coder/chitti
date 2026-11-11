import { type BotStatus, botName, nameOf } from "./bots.logic.ts";
import { andList, cardAsked, handoffOpen, isTalk, needsHim, openHandoffs, pickedText, talkText } from "./chat.logic.ts";
import { hasFields } from "./dynamicCard.logic.ts";
import { plainLine } from "./markdown.logic.ts";
import { phonePlugin } from "./phone.logic.ts";
import type { AppState, BotState, Card, ChatItem, ChatItemOf, ChittiEvent, Handoff, NoteHandoff } from "./protocol.ts";
import {
  alreadySeen,
  isWatch,
  keepRoutines,
  readsAutomatically,
  withSeen,
  withSignalMatched,
  withSignalsRan,
  withSignalsReturned,
} from "./signals.logic.ts";

export const emptyState = (): AppState => ({
  seq: 0,
  bots: {},
  facts: {},
  memoryChanges: {},
  tidy: {},
  notedAt: {},
  routines: {},
  leases: {},
  rules: {},
  activity: [],
  devices: {},
  plugins: {},
  handoffs: {},
  t3Threads: {},
  signalsSeen: [],
  signalHorizons: {},
});

export const ACTIVITY_KEPT = 500;

export const ITEMS_KEPT = 300;

export function applyEvent(state: AppState, event: ChittiEvent): AppState {
  if (event.seq <= state.seq) return state;
  const next = { ...state, seq: event.seq };
  switch (event.type) {
    case "fact.added":
      return {
        ...next,
        facts: { ...state.facts, [event.fact.id]: event.fact },
        memoryChanges: memoryChanged(state.memoryChanges, event.seq, event.fact.id, event.fact.scope),
      };
    case "fact.updated": {
      const fact = state.facts[event.factId];
      return fact
        ? {
            ...next,
            facts: { ...state.facts, [fact.id]: { ...fact, ...event.patch } },
            memoryChanges: memoryChanged(
              state.memoryChanges,
              event.seq,
              fact.id,
              fact.scope,
              event.patch.scope ?? fact.scope,
            ),
          }
        : next;
    }
    case "fact.removed": {
      const fact = state.facts[event.factId];
      return fact
        ? {
            ...next,
            facts: without(state.facts, fact.id),
            memoryChanges: memoryChanged(state.memoryChanges, event.seq, fact.id, fact.scope),
          }
        : next;
    }
    case "tidy.proposed":
      return { ...next, tidy: { ...state.tidy, [event.proposal.id]: event.proposal } };
    case "memory.noted":
      return { ...next, notedAt: { ...state.notedAt, [event.botId]: event.through } };
    case "tidy.resolved":
      return { ...next, tidy: without(state.tidy, event.proposalId) };
    case "routine.added":
      return { ...next, routines: { ...state.routines, [event.routine.id]: event.routine } };
    case "routine.updated": {
      const r = state.routines[event.routineId];
      if (!r) return next;
      const updated = { ...next, routines: { ...state.routines, [r.id]: { ...r, ...event.patch } } };
      const s = state.bots[r.botId];
      const edited =
        event.patch.schedule && s?.signals
          ? {
              ...updated,
              bots: { ...updated.bots, [s.bot.id]: { ...s, signals: keepRoutines(s.signals, (id) => id !== r.id) } },
            }
          : updated;
      return withWatchablePending(edited);
    }
    case "routine.removed": {
      const r = state.routines[event.routineId];
      const removed = { ...next, routines: without(state.routines, event.routineId) };
      return r ? withWatchablePending(removed) : removed;
    }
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
      const ran = { ...next, routines: { ...state.routines, [r.id]: { ...r, lastRunAt: event.at } } };
      const s = ran.bots[r.botId];
      if (!s) return ran;
      return { ...ran, bots: { ...ran.bots, [r.botId]: { ...s, routineRan: { title: r.title, at: event.at } } } };
    }
    case "rule.set":
      return withWatchablePending({
        ...next,
        rules: { ...state.rules, [`${event.botId ? `${event.botId}:` : ""}${event.app}:${event.group}`]: event.action },
      });
    case "plugin.set":
      return { ...next, plugins: { ...state.plugins, [event.plugin]: event.on } };
    case "handoff.asked": {
      const h = {
        ...event.handoff,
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
      if (!h) return next;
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
      if (!h) return next;
      return { ...next, handoffs: { ...state.handoffs, [h.id]: { ...h, nudgedAt: event.at } } };
    }
    case "handoff.closed": {
      const h = state.handoffs[event.handoffId];
      if (!h || h.answer || h.closed) return next;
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
    case "t3.thread":
      return { ...next, t3Threads: { ...state.t3Threads, [event.thread.id]: event.thread } };
    case "device.registered":
      return { ...next, devices: { ...state.devices, [event.device.id]: event.device } };
    case "device.removed":
      return { ...next, devices: without(state.devices, event.deviceId) };
    case "tool.used":
      return { ...next, activity: [...state.activity, event.use].slice(-ACTIVITY_KEPT) };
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
            items: [],
            turn: null,
            harness: null,
            sessions: {},
          },
        },
      };
    case "bot.deleted":
      return {
        ...next,
        bots: without(state.bots, event.botId),
        memoryChanges: Object.values(state.facts)
          .filter((fact) => fact.scope === event.botId)
          .reduce((changes, fact) => memoryChanged(changes, event.seq, fact.id, fact.scope), state.memoryChanges),
        facts: Object.fromEntries(Object.entries(state.facts).filter(([, f]) => f.scope !== event.botId)),
        routines: Object.fromEntries(Object.entries(state.routines).filter(([, r]) => r.botId !== event.botId)),
      };
    case "bot.updated": {
      const s = state.bots[event.botId];
      if (!s) return next;
      const updated = { ...next, bots: { ...state.bots, [event.botId]: reduceBot(s, event) } };
      return event.patch.apps ? withWatchablePending(updated) : updated;
    }
    default: {
      const botId = event.type === "item.added" ? event.item.botId : event.botId;
      const current = state.bots[botId];
      if (!current) return next;
      return { ...next, bots: { ...state.bots, [botId]: reduceBot(current, event) } };
    }
  }
}

const gist = (text: string) => {
  const line = plainLine(text);
  return line.length > 140 ? `${line.slice(0, 139)}…` : line;
};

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
  return { ...state, bots: { ...state.bots, [botId]: { ...s, items: [...s.items, note].slice(-ITEMS_KEPT) } } };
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

function memoryChanged(changes: AppState["memoryChanges"], seq: number, factId: string, ...scopes: string[]) {
  return { ...changes, [factId]: { seq, scopes: [...new Set([...(changes[factId]?.scopes ?? []), ...scopes])] } };
}

function withWatchablePending(state: AppState): AppState {
  let bots = state.bots;
  for (const s of Object.values(state.bots)) {
    if (!s.signals?.pending.length) continue;
    const signals = keepRoutines(s.signals, (id) => {
      const r = state.routines[id];
      return Boolean(r?.enabled && isWatch(r.schedule) && readsAutomatically(state, s.bot.apps, r.schedule));
    });
    bots = { ...bots, [s.bot.id]: { ...s, signals } };
  }
  return bots === state.bots ? state : { ...state, bots };
}

function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  const { [key]: _gone, ...rest } = record;
  return rest;
}

function reduceBot(s: BotState, event: ChittiEvent): BotState {
  switch (event.type) {
    case "bot.updated": {
      const { name, ...bot } = { ...s.bot, ...event.patch };
      return { ...s, bot: name ? { ...bot, name } : bot };
    }
    case "item.added": {
      if (isRetired(event.item)) return s;
      const routine = event.item.kind === "bot" ? s.routineRan : undefined;
      const item = routine && event.item.kind === "bot" ? { ...event.item, routine: routine.title } : event.item;
      const items = [...s.items.filter((i) => i.id !== item.id), item].slice(-ITEMS_KEPT);
      if (!routine) return { ...s, items };
      const { routineRan: _ran, ...rest } = s;
      return { ...rest, items };
    }
    case "bot.paused":
      return { ...s, paused: event.reason };
    case "bot.resumed": {
      const { paused: _paused, ...rest } = s;
      return rest;
    }
    case "queue.changed": {
      const { queue: _queue, ...rest } = s;
      return event.queue.length ? { ...rest, queue: event.queue } : rest;
    }
    case "cutoff.changed": {
      const { cutOff: _cutOff, ...rest } = s;
      return event.tasks.length ? { ...rest, cutOff: event.tasks } : rest;
    }
    case "reports.changed": {
      const { reports: _reports, ...rest } = s;
      return event.reports.length ? { ...rest, reports: event.reports } : rest;
    }
    case "steps.updated":
      return mapItem(s, event.itemId, (i) => (i.kind === "steps" ? { ...i, steps: event.steps, open: event.open } : i));
    case "card.answered":
      return mapItem(s, event.itemId, (i) => (i.kind === "card" ? { ...i, answer: event.answer } : i));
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
        turn: { id: event.turnId, harness: event.harness, startedAt: event.at },
        harness: event.harness,
        heardAt: event.at,
      };
    case "turn.ended": {
      if (s.turn?.id !== event.turnId) return s;
      const session = s.sessions[s.turn.harness];
      const { routineRan, ...rest } = s;
      const keepRoutine = routineRan && routineRan.at > s.turn.startedAt ? { routineRan } : {};
      return {
        ...rest,
        ...keepRoutine,
        turn: null,
        sessions: session ? { ...s.sessions, [s.turn.harness]: { ...session, lastTurnAt: event.at } } : s.sessions,
      };
    }
    case "turn.stopped":
      return s.turn?.id === event.turnId ? { ...s, turn: { ...s.turn, stopped: true } } : s;
    case "session.started":
      return {
        ...s,
        sessions: {
          ...s.sessions,
          [event.harness]: {
            session: event.session,
            startedAt: event.at,
            lastTurnAt: event.at,
            usedTokens: 0,
            windowTokens: null,
          },
        },
      };
    case "session.usage": {
      const session = s.sessions[event.harness];
      if (!session) return s;
      return {
        ...s,
        sessions: {
          ...s.sessions,
          [event.harness]: { ...session, usedTokens: event.usedTokens, windowTokens: event.windowTokens },
        },
      };
    }
    case "call.started": {
      const item: ChatItem = {
        kind: "call",
        id: event.callId,
        botId: s.bot.id,
        at: event.at,
        from: event.from,
        reason: event.reason,
        status: "ringing",
        answeredAt: null,
        endedAt: null,
        endedSeq: null,
        lines: [],
        done: [],
      };
      return {
        ...s,
        items: [...s.items, item].slice(-ITEMS_KEPT),
        call: { id: event.callId, status: "ringing", at: event.at },
      };
    }
    case "call.answered":
      return {
        ...mapCall(s, event.callId, (c) => ({ ...c, status: "live", answeredAt: event.at })),
        call: s.call?.id === event.callId ? { ...s.call, status: "live" } : s.call,
      };
    case "call.said":
      return mapCall(s, event.callId, (c) => ({
        ...c,
        lines: [...c.lines, { role: event.role, text: event.text, at: event.at }],
      }));
    case "call.did":
      return mapCall(s, event.callId, (c) => ({ ...c, done: [...c.done, event.text] }));
    case "call.ended":
      return {
        ...mapCall(s, event.callId, (c) => ({ ...c, status: event.status, endedAt: event.at, endedSeq: event.seq })),
        call: s.call?.id === event.callId ? null : s.call,
      };
    case "work.started":
      return {
        ...s,
        works: [
          ...(s.works ?? []),
          {
            id: event.workId,
            task: event.task,
            worker: event.worker ?? "sol",
            harness: event.harness ?? "codex",
            startedAt: event.at,
          },
        ],
      };
    case "work.ended":
      return s.works?.some((w) => w.id === event.workId)
        ? { ...s, works: s.works.filter((w) => w.id !== event.workId) }
        : s;
    default:
      return s;
  }
}

function mapItem(s: BotState, id: string, f: (i: ChatItem) => ChatItem): BotState {
  return { ...s, items: s.items.map((i) => (i.id === id ? f(i) : i)) };
}

function mapCall(s: BotState, id: string, f: (c: ChatItemOf<"call">) => ChatItemOf<"call">): BotState {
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

export function endedCards(s: BotState): string[] {
  const picks = new Set(
    s.items.flatMap((i) =>
      i.kind === "card" && i.card.type === "question" && i.answer?.type === "option"
        ? [pickedText(i.card, i.answer.key)]
        : [],
    ),
  );
  const ended: string[] = [];
  const askedLater = new Set<string>();
  let heAnswered = false;
  for (let i = s.items.length - 1; i >= 0; i--) {
    const item = s.items[i]!;
    if (item.kind === "user" && !picks.has(item.text)) heAnswered = true;
    if (item.kind !== "card") continue;
    const asks = askKey(item);
    const askedAgain = asks !== null && askedLater.has(asks);
    if (asks) askedLater.add(asks);
    if (item.answer) continue;
    const thisTurn = Boolean(s.turn && item.at >= s.turn.startedAt);
    const closesWhenHeWrites = item.card.type === "question" || (item.card.type === "dynamic" && hasFields(item.card));
    if ((item.card.type === "watch" && !thisTurn) || (closesWhenHeWrites && heAnswered) || askedAgain)
      ended.push(item.id);
  }
  return ended;
}

function askKey(item: ChatItemOf<"card">): string | null {
  const { card } = item;
  if (item.waits || !needsHim(card)) return null;
  if (card.type !== "approval" && card.type !== "question" && card.type !== "dynamic") return null;
  return `${card.type}:${cardAsked(card).trim().replace(/\s+/g, " ").toLowerCase()}`;
}

export function summarize(s: BotState): BotSummary {
  if (s.call?.status === "live")
    return { id: s.bot.id, name: botName(s.bot), status: "work", line: "On a call", statusAt: s.call.at };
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
  const card = openCard(s);
  if (card) return { id: s.bot.id, name: botName(s.bot), status: "need", line: cardLine(card.card), statusAt: card.at };
  const last = [...s.items].reverse().find((i) => i.kind === "bot" || i.kind === "steps" || i.kind === "error");
  if (s.turn) {
    const helping = openHandoffs(s, "helped");
    const watching = s.items.at(-1);
    const line =
      watching?.kind === "card" && watching.card.type === "watch" && !watching.answer
        ? watching.card.note
        : last?.kind === "steps" && last.at >= s.turn.startedAt
          ? `${last.steps.at(-1)?.title ?? "Working"}…`
          : last?.kind === "bot" && last.at >= s.turn.startedAt
            ? last.text
            : helping.length
              ? `Helping ${andList(helping)}…`
              : "Working…";
    return { id: s.bot.id, name: botName(s.bot), status: "work", line: firstLine(line), statusAt: s.turn.startedAt };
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
  const line = isTalk(said) ? talkText(said) : said && "text" in said ? said.text : s.bot.about;
  return {
    id: s.bot.id,
    name: botName(s.bot),
    status: "done",
    line: firstLine(line),
    statusAt: said?.at ?? s.bot.createdAt,
  };
}

function cardLine(card: Card): string {
  if (card.type === "question") return card.prompt;
  if (card.type === "approval") return card.title;
  if (card.type === "dynamic") return card.title;
  if (card.type === "blocked") return `${card.reason} Tap to take over.`;
  if (card.type === "login") return `Sign in to ${card.site}`;
  if (card.type === "login-code") return `Enter the code for ${card.site}`;
  if (card.type === "login-phone") return `Approve the sign-in for ${card.site} on your phone`;
  if (card.type === "login-permission") return `Allow your ${card.site} login?`;
  if (card.type === "phone-access") return `Allow ${phonePlugin(card.plugin)?.name ?? card.plugin} on your phone?`;
  return card.note;
}

function firstLine(text: string) {
  return plainLine(text).slice(0, 140);
}
