import { expect, test } from "bun:test";
import type { AppState, Bot, Card, ChittiEvent, EventBody, Routine } from "./protocol.ts";
import { routineRows } from "./routineList.logic.ts";
import { applyEvent, emptyState } from "./state.logic.ts";

const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 0).getTime();
const now = at(21, 12);

const bot = (id: string, extra: Partial<Bot> = {}): EventBody => ({
  type: "bot.created",
  bot: { id, color: "blue", blob: 0, job: "", task: "", apps: [], skills: [], createdAt: 0, ...extra },
});
const daily = (time: string): Routine["schedule"] => ({ kind: "weekly", time, days: [0, 1, 2, 3, 4, 5, 6] });
const routine = (id: string, botId: string, schedule = daily("16:00"), enabled = true): EventBody => ({
  type: "routine.added",
  routine: { id, botId, title: id, prompt: `do ${id}`, schedule, enabled, createdAt: 0, lastRunAt: null },
});
const started = (id: string, routineId: string, botId: string): EventBody => ({
  type: "routine.run.started",
  id,
  routineId,
  botId,
  title: routineId,
  causes: [],
});
const failed = (id: string, routineId: string, botId: string, reason: string): EventBody[] => [
  started(id, routineId, botId),
  { type: "routine.run.ended", id, botId, status: "failed", reason },
];
const pay: Card = {
  type: "approval",
  action: "pay",
  title: "Pay $12.20 to renew kausthubh.dev?",
  rows: [],
  confirm: "Pay",
  decline: "Not now",
};
const asks = (id: string, botId: string, card: Card, routineId?: string): EventBody => ({
  type: "item.added",
  item: { kind: "card", id, botId, at: now, answer: null, card, ...(routineId ? { routineId } : {}) },
});
const replay = (...events: EventBody[]): AppState =>
  events.reduce((s, body, i) => applyEvent(s, { ...body, seq: i + 1, at: now } as ChittiEvent), emptyState());
const shown = (state: AppState) => routineRows(state, now).map(({ routine, group }) => [routine.id, group]);

test("every bot's routines come in one list, the next to run first", () => {
  const state = replay(
    bot("school"),
    bot("inbox"),
    routine("tomorrow", "inbox", daily("07:00")),
    routine("webhook", "school", { kind: "webhook" }),
    routine("off", "inbox", daily("13:00"), false),
    routine("monthly", "school", { kind: "monthly", time: "09:00", day: 1 }),
    routine("tonight", "school", daily("20:00")),
  );
  expect(shown(state)).toEqual([
    ["tonight", "next"],
    ["tomorrow", "next"],
    ["monthly", "next"],
    ["webhook", "next"],
    ["off", "paused"],
  ]);
  const [tonight, , , webhook, off] = routineRows(state, now);
  expect(tonight).toMatchObject({
    when: "school · Every day at 8:00 PM",
    status: "Next: Today, 8:00 PM",
    problems: [],
    waitingCard: null,
  });
  expect(webhook!.status).toBe("");
  expect(off!.status).toBe("");
});

test("a failed run is at the top and says why, until a run goes well", () => {
  const events = [
    bot("school"),
    bot("infra"),
    routine("soon", "school", daily("13:00")),
    routine("renewals", "infra"),
    routine("moodle", "school", daily("20:00")),
    asks("card", "infra", pay, "renewals"),
    ...failed("run1", "moodle", "school", "Duo timed out."),
  ];
  const state = replay(...events);
  expect(shown(state)).toEqual([
    ["moodle", "look"],
    ["renewals", "look"],
    ["soon", "next"],
  ]);
  expect(routineRows(state, now)[0]!.problems).toEqual(["Today: Duo timed out."]);

  const paused: EventBody = { type: "routine.updated", routineId: "moodle", patch: { enabled: false } };
  expect(routineRows(replay(...events, paused), now)[0]).toMatchObject({
    group: "look",
    status: "Paused",
    problems: ["Today: Duo timed out."],
  });

  const well: EventBody[] = [
    started("run2", "moodle", "school"),
    { type: "routine.run.ended", id: "run2", botId: "school", status: "done", reason: "Done." },
  ];
  expect(shown(replay(...events, ...well))).toEqual([
    ["renewals", "look"],
    ["soon", "next"],
    ["moodle", "next"],
  ]);
});

test("only an open card the routine itself posted makes it wait", () => {
  const base = [bot("infra"), routine("renewals", "infra"), started("run", "renewals", "infra")];
  expect(routineRows(replay(...base, asks("card", "infra", pay)), now)[0]).toMatchObject({
    group: "next",
    status: "Running now · Next: Today, 4:00 PM",
  });
  const ran: EventBody = { type: "routine.ran", routineId: "renewals", source: "schedule" };
  expect(routineRows(replay(...base, ran), now)[0]!.status).toBe("Running now · Next: Today, 4:00 PM");
  expect(routineRows(replay(...base.slice(0, 2), ran), now)[0]!.status).toBe(
    "Next: Today, 4:00 PM · Last ran Today, 12:00 PM",
  );
  const waiting = {
    group: "look",
    status: "Next: Today, 4:00 PM",
    problems: ["Waiting for you: Pay $12.20 to renew kausthubh.dev?"],
    waitingCard: "card",
  };
  expect(routineRows(replay(...base, asks("card", "infra", pay, "renewals")), now)[0]).toMatchObject(waiting);
  const origin = { type: "routine" as const, routineId: "renewals" };
  expect(routineRows(replay(...base, asks("card", "infra", { ...pay, origin })), now)[0]).toMatchObject(waiting);
  const answered: EventBody = {
    type: "card.answered",
    botId: "infra",
    itemId: "card",
    answer: { type: "decline" },
  };
  expect(shown(replay(...base, asks("card", "infra", pay, "renewals"), answered))).toEqual([["renewals", "next"]]);
});

test("a paused bot's routines are paused, and a watch that can't read needs a look", () => {
  const mail: Routine["schedule"] = { kind: "gmail", account: "school", words: [] };
  const state = replay(
    bot("school"),
    bot("infra", { paused: true }),
    routine("mail", "school", mail),
    routine("resting", "infra", mail),
  );
  expect(routineRows(state, now)).toMatchObject([
    { routine: { id: "mail" }, group: "look", problems: ["Not running · this bot can't use gmail/school"] },
    { routine: { id: "resting" }, group: "paused", status: "infra is paused", problems: [] },
  ]);
});
