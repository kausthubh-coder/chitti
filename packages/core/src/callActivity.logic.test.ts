import { expect, test } from "bun:test";
import { callActivity } from "./callActivity.logic.ts";
import type { ChittiEvent, EventBody } from "./protocol.ts";
import { applyEvent, emptyState } from "./state.logic.ts";
import { compactCatchup, summaryState } from "./sync.logic.ts";

const botId = "atlas";
const live = { botId, callId: "a" };
const start: EventBody[] = [
  {
    type: "bot.created",
    bot: { id: botId, color: "teal", blob: 1, about: "", task: "", apps: ["plugin.t3"], skills: [], createdAt: 0 },
  },
  { type: "plugin.set", plugin: "t3", on: true },
  { type: "call.started", ...live, from: "you", reason: null },
  { type: "call.answered", ...live },
];
const work: EventBody = {
  type: "work.started",
  botId,
  workId: "w",
  worker: "opus-2",
  task: "Private prompt",
  label: "Review changes",
};
const replay = (...events: EventBody[]) =>
  compactCatchup([...start, ...events].map((e, i) => ({ ...e, at: 1000, seq: i + 1 }) as ChittiEvent)).reduce(
    applyEvent,
    emptyState(),
  );
function rows(state: ReturnType<typeof replay>, now = 1000, online = true) {
  const call = state.bots.atlas?.items.find((i) => i.kind === "call");
  if (call?.kind !== "call") throw Error("Missing test call");
  return callActivity(summaryState(state), call, online, now);
}

test("only the current call contributes", () => {
  expect(rows(replay(work)).map((r) => r.title)).toEqual(["Working · Review changes"]);
  expect(rows(replay(work, { type: "call.ended", ...live, status: "ended" }))).toEqual([]);
  expect(rows(replay(work, { type: "call.started", botId, callId: "b", from: "you", reason: null }))).toEqual([]);
});

test("worker states take no attribution from step text, briefs or legacy defaults", () => {
  const state = replay(
    work,
    {
      type: "item.added",
      item: {
        kind: "steps",
        id: "w",
        botId,
        at: 1000,
        open: true,
        by: "worker",
        steps: [{ kind: "edit", title: "Private prompt: T3 subagent Astra" }],
      },
    },
    { type: "work.started", botId, workId: "legacy", task: "Private prompt" },
  );
  expect(rows(state).map((r) => [r.title, r.subtitle])).toEqual([
    ["Editing a file · Review changes", "Chitti worker · Opus 2"],
    ["Working", "Chitti worker"],
  ]);
  expect(JSON.stringify(rows(state))).not.toContain("Private");
  expect(rows(replay({ ...work, label: "Password reset" })).map((r) => r.title)).toEqual(["Working"]);
});

test("reconnect, stopped, finished and expiry survive replay", () => {
  expect(rows(replay(work), 1000, false).map((r) => r.title)).toEqual(["Reconnecting"]);
  const ended = replay(work, { type: "work.ended", workId: "w", botId, status: "completed" });
  expect(rows(ended).map((r) => r.title)).toEqual(["Finished · Review changes"]);
  expect(rows(ended, 17000)).toEqual([]);
  const stopped = replay(
    { type: "turn.started", botId, turnId: "t", harness: "claude" },
    work,
    { type: "turn.stopped", botId, turnId: "t" },
    { type: "work.ended", botId, workId: "w", status: "completed" },
    { type: "turn.ended", botId, turnId: "t", status: "completed" },
  );
  expect(rows(stopped).map((r) => r.title)).toEqual(["Stopped · Review changes"]);
});

test("a blocker that predates this call still needs attention", () => {
  const state = replay(
    { type: "turn.started", botId, turnId: "t", harness: "claude" },
    {
      type: "item.added",
      item: {
        kind: "card",
        id: "duo",
        botId,
        at: 800,
        card: { type: "blocked", screen: "tab", reason: "Private", target: null },
        answer: null,
      },
    },
  );
  expect(rows(state).map((r) => r.title)).toEqual(["Needs you"]);
});

test("a stopped or failed turn shows until it expires", () => {
  for (const status of ["interrupted", "failed"] as const) {
    const state = replay(
      { type: "turn.started", botId, turnId: "t", harness: "claude" },
      {
        type: "turn.ended",
        botId,
        turnId: "t",
        status,
      },
    );
    expect(rows(state).map((r) => r.title)).toEqual([status === "failed" ? "Failed" : "Stopped"]);
    expect(rows(state, 17000)).toEqual([]);
  }
});

test("deduplicate only the same turn's interrupted worker and manager", () => {
  const stopped: EventBody[] = [
    { type: "turn.started", botId, turnId: "first", harness: "claude" },
    work,
    { type: "turn.stopped", botId, turnId: "first" },
    { type: "work.ended", botId, workId: "w", status: "interrupted" },
    { type: "turn.ended", botId, turnId: "first", status: "interrupted" },
  ];
  expect(rows(replay(...stopped)).map((r) => r.id)).toEqual(["w"]);
  expect(
    rows(
      replay(
        ...stopped,
        { type: "turn.started", botId, turnId: "second", harness: "claude" },
        { type: "turn.ended", botId, turnId: "second", status: "interrupted" },
      ),
    ).map((r) => r.id),
  ).toEqual(["second", "w"]);
});

test("the bot's own thinking and finished answers stay out, since the call's big state shows them", () => {
  const turn: EventBody = { type: "turn.started", botId, turnId: "t", harness: "claude" };
  const steps: EventBody = {
    type: "item.added",
    item: { kind: "steps", id: "s", botId, at: 1000, open: true, steps: [{ kind: "search", title: "Read notes" }] },
  };
  expect(rows(replay(turn, steps))).toEqual([]);
  expect(rows(replay(turn, { type: "turn.ended", botId, turnId: "t", status: "completed" }))).toEqual([]);
  expect(rows(replay(turn, steps, work)).map((r) => r.id)).toEqual(["w"]);
});
