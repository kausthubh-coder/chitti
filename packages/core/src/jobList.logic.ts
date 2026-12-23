import { andList, needsHim } from "./chat.logic.ts";
import type { AppState, BotState, CardState, ChatItem, ChittiEvent, JobItem, JobList } from "./protocol.ts";
import { waitingOn } from "./questions.logic.ts";

const LISTS_KEPT = 10;
const PACE_ITEMS = 5;
const STEADY = 3;
const NAMES_SHOWN = 2;
const MINUTE = 60_000;

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export const itemNamed = (list: JobList, name: string) => list.items.find((item) => sameName(item.name, name));

const setDown = (item: JobItem): JobItem => (item.state === "now" ? { ...item, state: "left" } : item);

const putDown = (list: JobList, workId: string | undefined): JobList => ({
  ...list,
  items: list.items.map((item) => (item.workId === workId ? setDown(item) : item)),
});

function marked(list: JobList, event: Extract<ChittiEvent, { type: "list.marked" }>): JobList {
  const { workId, at } = event;
  return event.marks.reduce((current, { name, state, note }) => {
    const free = state === "now" ? putDown(current, workId) : current;
    return {
      ...free,
      items: free.items.map((item) => {
        if (!sameName(item.name, name)) return item;
        const { note: _note, workId: _workId, ...rest } = item;
        return {
          ...rest,
          state,
          at,
          ...(workId ? { workId } : {}),
          ...(note ? { note } : {}),
          ...(state === "now" ? { startedAt: at } : {}),
        };
      }),
    };
  }, list);
}

function heldByCard(list: JobList, item: Extract<ChatItem, { kind: "card" }>): JobList {
  const { waiter, supersedes = [] } = item;
  if (list.endedAt || waiter?.kind !== "message" || item.answer || !needsHim(item.card)) return list;
  if (waitingOn(waiter).some((name) => itemNamed(list, name))) return list;
  const replaces = list.items.some(({ card }) => card && supersedes.includes(card));
  return {
    ...list,
    items: list.items.map((one) =>
      (replaces ? one.card && supersedes.includes(one.card) : one.state === "now" && one.workId === waiter.workId)
        ? { ...one, card: item.id }
        : one,
    ),
  };
}

export function listsAfter(lists: JobList[], event: ChittiEvent): JobList[] {
  const update = (f: (list: JobList) => JobList) => lists.map(f);
  switch (event.type) {
    case "list.changed": {
      const before = lists.find(({ id }) => id === event.listId);
      const { endedAt: _endedAt, ...open } = before ?? {
        id: event.listId,
        botId: event.botId,
        startedAt: event.at,
        items: [],
      };
      const list: JobList = {
        ...open,
        title: event.title,
        verb: event.verb,
        changedAt: event.at,
        items: [...open.items, ...event.add.map((name): JobItem => ({ name, state: "left" }))],
      };
      return before ? update((one) => (one === before ? list : one)) : [...lists, list].slice(-LISTS_KEPT);
    }
    case "list.marked":
      return update((list) => {
        if (list.id !== event.listId) return list;
        const { endedAt: _endedAt, ...open } = marked(list, event);
        return { ...open, changedAt: event.at };
      });
    case "work.ended":
      return update((list) => putDown(list, event.workId));
    case "turn.ended":
      return update((list) => (list.endedAt ? list : { ...list, endedAt: event.at, items: list.items.map(setDown) }));
    case "item.added": {
      const { item } = event;
      return item.kind === "card" ? update((list) => heldByCard(list, item)) : lists;
    }
    default:
      return lists;
  }
}

const unfinished = (list: JobList) => list.items.some(({ state }) => state === "left" || state === "now");

export function atTheSameTime(a: JobList, b: JobList): boolean {
  const [first, second] = a.startedAt <= b.startedAt ? [a, b] : [b, a];
  return first.endedAt === second.endedAt && (unfinished(first) || first.changedAt > second.startedAt);
}

const addedUp = (a: JobList, b: JobList): JobList => ({
  ...a,
  title: `${a.title}, ${b.title}`,
  verb: a.verb === b.verb ? a.verb : "done",
  changedAt: Math.max(a.changedAt, b.changedAt),
  items: [...a.items, ...b.items],
});

export function addUpLists(lists: readonly JobList[]): JobList[] {
  const jobs: JobList[] = [];
  for (const list of [...lists].sort((a, b) => a.startedAt - b.startedAt)) {
    const side = jobs.findIndex((job) => atTheSameTime(job, list));
    if (side < 0) jobs.push(list);
    else jobs[side] = addedUp(jobs[side]!, list);
  }
  return jobs;
}

export function liveList(s: BotState): JobList | undefined {
  return s.turn ? addUpLists((s.lists ?? []).filter((list) => !list.endedAt)).at(-1) : undefined;
}

type Cards = AppState["cards"];

export function cardsFor(list: JobList, cards: Cards): (item: JobItem) => CardState[] {
  const naming = Object.values(cards).filter(({ botId, waiter }) => botId === list.botId && waitingOn(waiter).length);
  return (item) => [
    ...(item.card && cards[item.card] ? [cards[item.card]!] : []),
    ...naming.filter(({ waiter }) => waitingOn(waiter).some((name) => sameName(name, item.name))),
  ];
}

export type JobView = {
  total: number;
  done: JobItem[];
  waiting: JobItem[];
  now: JobItem[];
  left: JobItem[];
  notDone: JobItem[];
};

export function jobView(list: JobList, cards: Cards): JobView {
  const view: JobView = { total: list.items.length, done: [], waiting: [], now: [], left: [], notDone: [] };
  const asked = cardsFor(list, cards);
  for (const item of list.items) {
    if (item.state === "done") view.done.push(item);
    else if (item.state === "not-done") view.notDone.push(item);
    else if (asked(item).some(({ status }) => status === "open")) view.waiting.push(item);
    else view[item.state].push(item);
  }
  return view;
}

export function pace(list: JobList, cards: Cards): { ms: number; until: number } | null {
  const { done, now, left } = jobView(list, cards);
  const asked = cardsFor(list, cards);
  const took = done
    .filter((item) => !item.card && !asked(item).length && item.startedAt !== undefined && item.at !== undefined)
    .sort((a, b) => a.at! - b.at!)
    .slice(-PACE_ITEMS)
    .map((item) => item.at! - item.startedAt!);
  const slowest = Math.max(...took);
  if (took.length < PACE_ITEMS || !now.length || slowest > STEADY * Math.min(...took)) return null;
  const usual = took.reduce((sum, ms) => sum + ms, 0) / took.length;
  return {
    ms: (usual * (now.length + left.length)) / now.length,
    until: Math.min(...now.map((item) => item.startedAt!)) + slowest,
  };
}

function about(ms: number): string {
  const exact = Math.max(1, Math.round(ms / MINUTE));
  const step = exact < 10 ? 1 : exact < 60 ? 5 : 15;
  const minutes = Math.round(exact / step) * step;
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return rest ? `${Math.floor(minutes / 60)} h ${rest} min` : `${minutes / 60} h`;
}

export function timeLeft(list: JobList, cards: Cards, now: number): string | null {
  const known = pace(list, cards);
  return known && now <= known.until ? `About ${about(known.ms)} left` : null;
}

export const doneCount = (list: JobList) =>
  `${list.items.filter((item) => item.state === "done").length} of ${list.items.length} ${list.verb}`;

export function countLine(list: JobList, cards: Cards): string {
  const { waiting } = jobView(list, cards);
  return `${doneCount(list)}${waiting.length ? `, ${waiting.length} waiting for you` : ""}`;
}

export function nowLine(list: JobList, cards: Cards, at: number): string {
  const { now } = jobView(list, cards);
  const names = now.map(({ name }) => name);
  const shown = names.length > NAMES_SHOWN + 1 ? names.slice(0, NAMES_SHOWN) : names;
  const more = names.length - shown.length;
  const time = timeLeft(list, cards, at);
  return [
    ...(names.length ? [`On ${andList([...shown, ...(more ? [`${more} more`] : [])])} now.`] : []),
    ...(time ? [`${time}.`] : []),
  ].join(" ");
}

export function resultLine(list: JobList, cards: Cards): string {
  const { notDone, left } = jobView(list, cards);
  return [
    countLine(list, cards),
    ...(notDone.length ? [`${notDone.length} not ${list.verb}`] : []),
    ...(left.length ? [`${left.length} left`] : []),
  ].join(", ");
}

export function rowLine(list: JobList): string {
  const now = list.items.find((item) => item.state === "now");
  return now ? `On ${now.name}, ${doneCount(list)}` : doneCount(list);
}

export type JobReason = { why: string; items: JobItem[] };

export function reasons(items: readonly JobItem[]): JobReason[] {
  const found: JobReason[] = [];
  for (const item of items) {
    const why = item.note ?? "";
    const known = found.find((one) => sameName(one.why, why));
    if (known) known.items.push(item);
    else found.push({ why, items: [item] });
  }
  return found;
}

const RUN = 3;

export function newRunOfReason(list: JobList, before: JobList): string | null {
  const run = (one: JobList) => {
    const settled = one.items
      .filter((item) => item.state === "done" || item.state === "not-done")
      .sort((a, b) => a.at! - b.at!);
    const reached = new Map<string, string>();
    let streak: JobItem[] = [];
    for (const item of settled) {
      const same = item.state === "not-done" && sameName(streak[0]?.note ?? item.note ?? "", item.note ?? "");
      streak = same ? [...streak, item] : item.state === "not-done" ? [item] : [];
      if (streak.length >= RUN && item.note) reached.set(item.note.trim().toLowerCase(), item.note);
    }
    return reached;
  };
  const told = run(before);
  for (const [key, why] of run(list)) if (!told.has(key)) return why;
  return null;
}
