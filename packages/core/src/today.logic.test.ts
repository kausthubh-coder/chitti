import { expect, test } from "bun:test";
import type { Bot, Card, ChittiEvent, EventBody } from "./protocol.ts";
import { applyEvent, emptyState } from "./state.logic.ts";
import {
  accountLine,
  accountProblemTitle,
  calmLine,
  holderLine,
  jobOf,
  jobStatus,
  screenHolder,
  todayOf,
  upcomingLabel,
  workingMeta,
} from "./today.logic.ts";

const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 7, 20, 0);

const makeBot = (id: string, apps: string[] = []): Bot => ({
  id,
  color: "blue",
  blob: 0,
  about: "",
  task: "",
  apps,
  skills: [],
  createdAt: 1,
});

function replay(events: [number, EventBody][]) {
  return events.reduce((s, [at, body], i) => applyEvent(s, { ...body, seq: i + 1, at } as ChittiEvent), emptyState());
}

const card = (botId: string, id: string, at: number, c: Card): [number, EventBody] => [
  at,
  { type: "item.added", item: { kind: "card", id, botId, at, card: c, answer: null } },
];

const pay: Card = {
  type: "approval",
  action: "pay",
  title: "Pay $12.20 to Namecheap",
  rows: [],
  confirm: "Pay $12.20",
  decline: "Don't",
};
const duo: Card = { type: "blocked", reason: "Moodle wants a Duo check.", screen: "tab", target: "moodle.school.edu" };
const ask: Card = { type: "question", prompt: "Unsubscribe from which?", options: [{ key: "A", label: "All" }] };
const reconnect: Card = {
  type: "dynamic",
  title: "Sign in to Gmail (school) again",
  blocks: [{ type: "links", links: [{ label: "Reconnect", url: "/api/connections/reconnect/gmail/school" }] }],
  submit: "Send",
  dismiss: "Not now",
};

const busyDay = (): [number, EventBody][] => [
  [T0, { type: "bot.created", bot: makeBot("school", ["gmail", "moodle"]) }],
  [T0, { type: "bot.created", bot: makeBot("infra") }],
  [T0, { type: "bot.created", bot: makeBot("inbox", ["gmail/school"]) }],
  [T0, { type: "bot.created", bot: makeBot("research") }],
  [
    T0,
    {
      type: "routine.added",
      routine: {
        id: "webassign",
        botId: "school",
        title: "Morning WebAssign check",
        prompt: "",
        schedule: { kind: "weekly", time: "07:00", days: [1] },
        enabled: true,
        createdAt: T0,
        lastRunAt: null,
      },
    },
  ],
  [
    T0,
    {
      type: "routine.run.started",
      id: "run-1",
      routineId: "webassign",
      botId: "school",
      title: "Morning WebAssign check",
      causes: [],
    },
  ],
  [
    T0 + MIN,
    {
      type: "routine.run.ended",
      id: "run-1",
      botId: "school",
      status: "failed",
      reason: "WebAssign's sign-in page didn't load.",
    },
  ],
  [
    T0 + 2 * MIN,
    { type: "routine.upcoming", routineId: "webassign", upcoming: { kind: "scheduled", at: T0 + 11 * 60 * MIN } },
  ],
  card("inbox", "ask", T0 + 3 * MIN, ask),
  card("infra", "pay", T0 + 4 * MIN, pay),
  card("inbox", "reconnect", T0 + 5 * MIN, reconnect),
  [
    T0 + 5 * MIN,
    {
      type: "account.health",
      app: "gmail",
      account: "school",
      record: { health: "signin", problem: null, at: T0 + 5 * MIN },
    },
  ],
  [T0 + 6 * MIN, { type: "card.reminded", botId: "infra", itemId: "pay", remindedAt: T0 + 64 * MIN }],
  [T0 + 10 * MIN, { type: "turn.started", botId: "research", turnId: "t1", harness: "codex" }],
  [
    T0 + 11 * MIN,
    {
      type: "work.started",
      botId: "research",
      workId: "w1",
      task: "Find a laptop stand under $60",
      label: "Laptop stands",
    },
  ],
  [
    T0 + 12 * MIN,
    {
      type: "item.added",
      item: {
        kind: "steps",
        id: "s1",
        botId: "research",
        at: T0 + 12 * MIN,
        by: "worker",
        open: true,
        steps: [
          { kind: "search", title: "Searched the web" },
          { kind: "browse", title: "Used Chrome", host: "rtings.com", at: T0 + 20 * MIN },
        ],
      },
    },
  ],
];

test("a busy day groups what waits by what he has to do, oldest first", () => {
  const today = todayOf(replay(busyDay()));
  expect(today.now).toEqual([]);
  expect(today.approve.map((entry) => entry.key)).toEqual(["card:pay", "card:ask"]);
  expect(today.approve[0]).toMatchObject({ kind: "card", botId: "infra", remindedAt: T0 + 64 * MIN });
  expect(today.fix.map((entry) => entry.key)).toEqual(["run:run-1", "account:gmail/school"]);
  expect(today.fix[0]).toMatchObject({ title: "Morning WebAssign check didn't finish" });
  expect(today.fix[1]).toMatchObject({ botIds: ["inbox", "school"] });
  expect(today.count).toBe(4);
});

test("a reconnect card for an account Today lists is not shown twice", () => {
  const state = replay(busyDay());
  const keys = [...todayOf(state).approve, ...todayOf(state).fix].map((entry) => entry.key);
  expect(keys).not.toContain("card:reconnect");
  expect(accountLine(state, todayOf(state).fix[1] as never)).toMatch(/^inbox and school can't use it/);
});

test("working bots show their label, newest step with its site, and times", () => {
  const today = todayOf(replay(busyDay()));
  expect(today.working).toEqual([
    {
      botId: "research",
      label: "Laptop stands",
      startedAt: T0 + 11 * MIN,
      line: "Used Chrome on rtings.com",
      waiting: false,
      lastStepAt: T0 + 20 * MIN,
    },
  ]);
  expect(workingMeta(today.working[0]!, T0 + 43 * MIN)).toBe("On it 32 min · last step 23 min ago");
});

test("coming up lists timed routines in order and says tomorrow", () => {
  const today = todayOf(replay(busyDay()));
  expect(today.upcoming.map((r) => r.title)).toEqual(["Morning WebAssign check"]);
  const at = new Date(T0);
  at.setDate(at.getDate() + 1);
  at.setHours(7, 0, 0, 0);
  expect(upcomingLabel({ kind: "scheduled", at: at.getTime() }, T0)).toBe("tomorrow 7:00 AM");
  expect(upcomingLabel({ kind: "watching" }, T0)).toBe("watching");
});

test("dismissing or rerunning a failed run takes it off Today", () => {
  const events = busyDay();
  const dismissed = replay([...events, [T0 + 30 * MIN, { type: "run.dismissed", runId: "run-1" }]]);
  expect(todayOf(dismissed).fix.map((entry) => entry.key)).toEqual(["account:gmail/school"]);
  const reran = replay([...events, [T0 + 30 * MIN, { type: "routine.ran", routineId: "webassign", source: "manual" }]]);
  expect(todayOf(reran).fix.map((entry) => entry.key)).toEqual(["account:gmail/school"]);
});

test("a live take-over needs him now, and the job names who has the screen", () => {
  const state = replay([
    ...busyDay(),
    [T0 + 30 * MIN, { type: "turn.started", botId: "school", turnId: "t2", harness: "codex" }],
    card("school", "duo", T0 + 31 * MIN, duo),
    [T0 + 31 * MIN, { type: "lease.changed", resource: "browser:school", holder: "school", epoch: 1 }],
  ]);
  const today = todayOf(state);
  expect(today.now.map((entry) => entry.key)).toEqual(["card:duo"]);
  expect(today.working[0]).toMatchObject({
    botId: "school",
    waiting: true,
    line: "Waiting on you: Moodle wants a Duo check.",
  });
  const holder = screenHolder(state, "school", "tab");
  expect(holder).toEqual({ kind: "bot", botId: "school" });
  expect(holderLine(state, holder!)).toBe("school has the screen");
  const yours = replay([
    ...busyDay(),
    [T0 + 31 * MIN, { type: "lease.changed", resource: "browser:school", holder: "you", epoch: 2 }],
  ]);
  expect(holderLine(yours, screenHolder(yours, "school", "tab")!)).toBe("You have the screen");
  const mac = replay([
    ...busyDay(),
    [T0 + 31 * MIN, { type: "lease.changed", resource: "desktop", holder: "research", epoch: 3 }],
  ]);
  expect(holderLine(mac, screenHolder(mac, "school", "desktop")!)).toBe("research has the Mac");
  expect(jobOf(state, "school")).toMatchObject({ card: { id: "duo" }, steps: [], task: null });
});

test("the job sheet lists the job's steps and the bots it asked", () => {
  const state = replay([
    ...busyDay(),
    [
      T0 + 25 * MIN,
      { type: "handoff.asked", handoff: { id: "h1", from: "research", to: "school", task: "Is Thursday free?" } },
    ],
  ]);
  const job = jobOf(state, "research");
  expect(job).toMatchObject({ task: "Find a laptop stand under $60", startedAt: T0 + 11 * MIN });
  expect(job?.steps).toEqual([
    { kind: "search", text: "Searched the web", at: T0 + 12 * MIN },
    { kind: "browse", text: "Used Chrome on rtings.com", at: T0 + 20 * MIN },
  ]);
  expect(job?.asks.map((h) => h.task)).toEqual(["Is Thursday free?"]);
});

test("the job sheet says what the bot is doing in the chat's words", () => {
  const state = replay(busyDay());
  const school = state.bots.school;
  const research = state.bots.research;
  const infra = state.bots.infra;
  if (!school || !research || !infra) throw new Error("missing bot");
  expect(jobStatus(school, true, false)).toBe("waiting on you");
  expect(jobStatus(research, false, false)).toBe("browsing…");
  expect(jobStatus(research, false, true)).toBe("typing…");
  expect(jobStatus(infra, false, false)).toBe("done for now");
});

test("a calm day names who is still working", () => {
  const state = replay(busyDay());
  expect(calmLine(state, todayOf(state).working)).toBe("research is on one thing. The rest are done for now.");
  expect(calmLine(state, [])).toBe("Your bots are done for now.");
});

test("an account row names the app, the account and what's wrong", () => {
  const record = { health: "signin" as const, problem: null, at: T0 };
  expect(accountProblemTitle({ app: "gmail", account: "school", record })).toBe("Gmail · school needs sign-in");
  expect(accountProblemTitle({ app: "zoom", account: "main", record: { ...record, health: "failing" } })).toBe(
    "Zoom is failing",
  );
});

test("an account problem without a full stop still reads as its own sentence", () => {
  const state = replay([
    [T0, { type: "bot.created", bot: makeBot("inbox", ["cal"]) }],
    [
      T0,
      {
        type: "account.health",
        app: "cal",
        account: "main",
        record: { health: "signin", problem: "Google Calendar stopped accepting the sign-in on Dec 5", at: T0 },
      },
    ],
  ]);
  const account = todayOf(state).fix[0];
  expect(account?.kind).toBe("account");
  expect(accountLine(state, account as never)).toStartWith(
    "Google Calendar stopped accepting the sign-in on Dec 5. inbox can't use it until you sign in again.",
  );
});
