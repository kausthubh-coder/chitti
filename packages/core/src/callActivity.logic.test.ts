import { expect, test } from "bun:test";
import { callActivity } from "./callActivity.logic.ts";
import type { ChittiEvent, EventBody, T3Thread } from "./protocol.ts";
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
const thread: T3Thread = {
  botId,
  id: "mcp:one",
  project: "/projects/chitti",
  title: "Private prompt",
  waiting: false,
  status: "running",
  updatedAt: "2025-05-01",
  pr: null,
  activity: {
    callId: "a",
    checkedAt: 1000,
    model: "gpt-6.3-astra",
    subagents: [{ id: "child", model: "gpt-6.2-sol", status: "running" }],
  },
};
const t3 = (patch: Partial<T3Thread> = {}): EventBody => ({ type: "t3.thread", thread: { ...thread, ...patch } });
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

test("only the current bot and call contribute, and permissions apply at display time", () => {
  const state = replay(
    t3({ id: "other", botId: "elsewhere" }),
    t3({ id: "old", activity: { callId: "old", checkedAt: 900 } }),
    t3(),
  );
  expect(rows(state)).toEqual([
    {
      id: "t3:mcp:one",
      title: "Waiting on T3 · chitti",
      subtitle: "#mcp:one · gpt-6.3-astra · 1 subagent",
      details: ["Thread #mcp:one · Running", "T3 subagent #child · Running · gpt-6.2-sol"],
      tone: "waiting",
    },
  ]);
  expect(rows(replay(t3(), { type: "bot.updated", botId, patch: { apps: [] } }))).toEqual([]);
  expect(rows(replay(t3(), { type: "rule.set", app: "plugin.t3", group: "read", action: "ask" }))).toEqual([]);
  expect(rows(replay(t3(), { type: "plugin.set", plugin: "t3", on: false }))).toEqual([]);
  expect(rows(replay(t3(), { type: "call.ended", ...live, status: "ended" }))).toEqual([]);
  expect(rows(replay(t3(), { type: "call.started", botId, callId: "b", from: "you", reason: null }))).toEqual([]);
});
test("worker and T3 states stay separate, with no attribution from step text, briefs or legacy defaults", () => {
  const state = replay(
    work,
    t3(),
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
    ["Writing · Review changes", "Chitti worker · Opus 2"],
    ["Working", "Chitti worker"],
    ["T3 running · chitti", "#mcp:one · gpt-6.3-astra · 1 subagent"],
  ]);
  expect(JSON.stringify(rows(state))).not.toContain("Private");
  expect(rows(replay({ ...work, label: "Password reset" }, t3({ title: "Bearer abcde" }))).map((r) => r.title)).toEqual(
    ["Working", "T3 running · chitti"],
  );
});
test("reconnect, stale, blocked, queued, stopped, finished and expiry survive replay", () => {
  const state = replay(t3());
  expect(rows(state, 1000, false).map((r) => r.title)).toEqual(["Reconnecting"]);
  expect(rows(state, 32000)[0]?.title).toBe("T3 status stale · chitti");
  expect(rows(state, 32000)[0]?.subtitle).toBe("#mcp:one");
  expect(rows(replay(t3({ waiting: true, status: "waiting" }), work))[0]?.title).toBe("T3 needs input · chitti");
  expect(rows(replay(t3({ status: "queued" })))[0]?.title).toBe("T3 queued · chitti");
  expect(
    rows(
      replay(
        t3({ status: "waiting", waiting: true, activity: { callId: "a", checkedAt: 1000, waitingOnThread: true } }),
      ),
    )[0]?.title,
  ).toBe("T3 waiting on thread · chitti");
  const ended = replay(
    work,
    { type: "work.ended", workId: "w", botId, status: "completed" },
    t3({ status: "interrupted" }),
  );
  expect(rows(ended).map((r) => r.title)).toEqual(["T3 stopped · chitti", "Finished · Review changes"]);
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

test("a continuing thread does not erase a stopped or failed turn", () => {
  for (const status of ["interrupted", "failed"] as const) {
    const state = replay({ type: "turn.started", botId, turnId: "t", harness: "claude" }, t3(), {
      type: "turn.ended",
      botId,
      turnId: "t",
      status,
    });
    expect(rows(state).map((r) => r.title)).toEqual([
      "Waiting on T3 · chitti",
      status === "failed" ? "Failed" : "Stopped",
    ]);
    expect(rows(state, 17000).map((r) => r.title)).toEqual(["Waiting on T3 · chitti"]);
  }
});

test("deduplicate only the same turn's interrupted worker and manager, even alongside T3", () => {
  const stopped: EventBody[] = [
    { type: "turn.started", botId, turnId: "first", harness: "claude" },
    work,
    { type: "turn.stopped", botId, turnId: "first" },
    { type: "work.ended", botId, workId: "w", status: "interrupted" },
    { type: "turn.ended", botId, turnId: "first", status: "interrupted" },
  ];
  expect(rows(replay(...stopped, t3())).map((r) => r.id)).toEqual(["t3:mcp:one", "w"]);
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
