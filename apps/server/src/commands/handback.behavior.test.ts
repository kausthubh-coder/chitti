import { expect } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browserResource, CHAT_ORIGIN, type Command } from "@chitti/core/protocol";
import { applyEvent, emptyState } from "@chitti/core/state.logic";
import { type Chitti, createChitti } from "../app.ts";
import { createCards } from "../cards/cards.ts";
import { postCard } from "../cards/ledger.ts";
import { openEventLog } from "../events/eventLog.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import type { ChittiChrome } from "../logins/chittiChrome.ts";
import { reviewTab, screenApprovalTool } from "../screen/screenApproval.ts";
import { afterConcurrentTest, concurrentTest as test } from "../testFixtures.ts";
import { toolRun } from "../tools/runContext.ts";

const botId = "school";
const resource = browserResource(botId);
const stop = { type: "turn.stop", botId } as const;
const create = { type: "bot.create", id: botId, about: "", apps: [] } satisfies Command;

async function until(check: () => boolean) {
  const deadline = Date.now() + 5000;
  while (!check()) {
    if (Date.now() >= deadline) throw new Error("Browser handback never settled");
    await Bun.sleep(5);
  }
}

function fixture(home = mkdtempSync(join(tmpdir(), "chitti-handback-"))) {
  const manager = new FakeHarness("claude", 1);
  const app = createChitti({
    home,
    sharedSkills: join(home, "shared-skills"),
    toolsBaseUrl: "http://127.0.0.1:1",
    manager: "opus",
    harnesses: { claude: manager, codex: new FakeHarness("codex", 2000) },
    browse: false,
  });
  const { log, dispatch } = app;
  const state = log.state;
  let closing: Promise<void> | undefined;
  const close = () => (closing ??= app.close());
  afterConcurrentTest(close);
  const send = (command: Command, id: string = crypto.randomUUID()) => {
    expect(dispatch(id, command)).toMatchObject({ ok: true });
  };
  if (!state().bots.school) send(create);
  function block(id: string, target = "quiz.example.test") {
    postCard(
      log,
      botId,
      id,
      { type: "blocked", screen: "tab", target, reason: `Choose a course on ${target}` },
      { kind: "tool", tool: "need_you", turnId: null },
    );
  }
  function take(itemId: string | null = null, bot = botId) {
    send({ type: "screen.take", botId: bot, screen: "tab", itemId });
    return state().takeOvers[browserResource(bot)]!.seq;
  }
  const chat = (text: string) => send({ type: "chat.send", botId, text });
  async function resumed() {
    await until(() => !app.runner.isPaused(botId) && !state().bots.school?.turn && !state().bots.school?.queue?.length);
    return manager.heard;
  }
  const replay = () => log.since(0).reduce(applyEvent, emptyState());
  return { app, home, close, log, state, send, block, take, chat, resumed, replay };
}

function give(
  takeoverSeq: number,
  outcome: "finished" | "stuck" = "finished",
): Extract<Command, { type: "screen.give" }> {
  return { type: "screen.give", botId, heldMs: 1800, cancel: false, takeoverSeq, outcome };
}

async function reviewedSubmit({ log, leases }: Chitti) {
  const origin = "https://quiz.example.test";
  const page = { id: "quiz", url: `${origin}/review` };
  let reviews = 0;
  let clicks = 0;
  const chrome = {
    pages: async () => [page],
    activePage: async () => page,
    connect: async () => ({
      async send(method: string) {
        if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "main", loaderId: "doc" } } };
        if (method === "Page.createIsolatedWorld") return { executionContextId: 1 };
        if (method !== "Runtime.evaluate") throw new Error(method);
        if (!log.approvalRun("submit")) {
          reviews++;
          return { result: { value: "a".repeat(64) } };
        }
        clicks++;
        return { result: { value: "clicked" } };
      },
      close() {},
    }),
  } as unknown as ChittiChrome;
  const chromeFor = async () => chrome;
  const cards = createCards(log, () => "submit", undefined, {
    leaving: async () => null,
    review: (...args) => reviewTab(leases, chromeFor, ...args),
  });
  const ctx = { botId, signal: new AbortController().signal };
  const request = cards.tools.find((tool) => tool.name === "request_approval")!;
  await request.run(
    request.input.parse({
      action: "submit",
      title: "Submit the quiz?",
      confirm: "Submit",
      details: [{ label: "Course", value: "Biology" }],
      screen_action: { kind: "tab", origin, control: "Submit" },
    }),
    ctx,
  );
  expect(reviews).toBe(1);
  const tool = screenApprovalTool(log, leases, chromeFor);
  return {
    approve: { type: "card.answer", botId, itemId: "submit", answer: { type: "approve" } } satisfies Command,
    perform: () => tool.run({ approval_id: "submit" }, ctx),
    clicks: () => clicks,
  };
}

for (const change of ["stop", "manager stop", "revision", "another worker"] as const) {
  test(`a reviewed screen action stays with its worker after ${change}`, async () => {
    const { app, state, replay, send } = fixture();
    await app.runner.work(botId, { task: "Check the course registration", workType: "computer" });
    const work = state().bots.school!.works![0]!;
    const { approve, perform, clicks } = await toolRun.run({ botId, worker: work.worker, origin: CHAT_ORIGIN }, () =>
      reviewedSubmit(app),
    );
    expect(state().cards.submit!.waiter).toMatchObject({ workId: work.id, revision: 0 });
    send(approve);
    if (change === "stop") send({ type: "work.stop", botId, workId: work.id, revision: 0 });
    if (change === "manager stop") app.runner.stopWork(botId, work.worker);
    if (change === "revision")
      await app.runner.work(botId, { worker: work.worker, task: "Only compare times", workType: "computer" });
    if (change === "another worker") {
      await app.runner.work(botId, { task: "Check the library", independent: true, workType: "computer" });
      const other = state().bots.school!.works!.find((w) => w.id !== work.id)!;
      send({ type: "work.stop", botId, workId: other.id, revision: 0 });
    }
    const outcome = await perform().catch(() => null);
    if (change === "another worker") {
      expect(outcome).toBe('Clicked "Submit" on the approved screen. Check the result there.');
      expect(clicks()).toBe(1);
    } else {
      expect({ outcome, clicks: clicks() }).toEqual({ outcome: null, clicks: 0 });
      expect(replay().cards.submit!.reviewEnded).toBe(true);
    }
  });
}

test("Stop during browser control frees the bot without a second Give back after disconnect", async () => {
  const { app, state, send, take, chat, resumed, replay } = fixture();
  const seq = take();
  send(stop);
  expect(state().leases[resource]).toBeUndefined();
  expect(replay().takeOvers[resource]).toBeUndefined();
  expect(app.dispatch("disconnected", give(seq)).ok).toBe(false);
  expect(await resumed()).toEqual([]);
  chat("Summarize my reading list");
  const request = state().bots.school!.items.findLast((item) => item.kind === "user")!;
  expect(await resumed()).toEqual([`[msg ${request.id.slice(0, 8)}] Summarize my reading list`]);
});

for (const end of ["finished", "corrected", "stopped"] as const) {
  test(`FreshConsent: an unused Submit approval cannot click after the step was ${end}`, async () => {
    const { app, take, chat, send, resumed, block, state } = fixture();
    const { approve, perform, clicks } = await reviewedSubmit(app);
    send(approve);
    await resumed();
    block("quiz");
    const seq = take("quiz");
    if (end === "corrected") chat("Do not submit the quiz.");
    if (end === "stopped") send(stop);
    if (end === "finished") send(give(seq));
    else if (state().leases[resource]) send({ type: "screen.give", botId, heldMs: 1200, cancel: false });
    await resumed();
    const result = await perform().catch(() => null);
    expect({ result, clicks: clicks() }).toEqual({ result: null, clicks: 0 });
  });
}

test("OneClick: a successful submission keeps its receipt across Take over and Give back", async () => {
  const { app, take, send, log, resumed } = fixture();
  const { approve, perform, clicks } = await reviewedSubmit(app);
  send(approve);
  await resumed();
  expect(await perform()).toContain('Clicked "Submit"');
  const receipt = log.approvalRun("submit");
  send(give(take()));
  await resumed();
  await expect(perform()).rejects.toThrow();
  expect(log.approvalRun("submit")).toEqual(receipt);
  expect(clicks()).toBe(1);
});

test("OnlySelectedStep: finishing one browser card never reports a second tab as finished", async () => {
  const { block, take, send, state, resumed } = fixture();
  block("books", "books.example.test");
  block("quiz");
  send(give(take("quiz")));
  const heard = await resumed();
  expect(state().cards.quiz?.close?.answer).toMatchObject({ type: "handled", outcome: "finished" });
  expect(state().cards.books?.close?.answer).toBeUndefined();
  expect(heard).toHaveLength(1);
});

test("OneReturn: simple Give back wakes the manager once even with two interrupted tabs", async () => {
  const { block, take, send, resumed } = fixture();
  block("books", "books.example.test");
  block("quiz");
  take("quiz");
  send({ type: "screen.give", botId, heldMs: 900, cancel: false });
  const heard = await resumed();
  expect(heard).toEqual([expect.stringContaining("gave it back")]);
});

test("OnlySelectedStep: a delayed Take over from a closed card cannot finish a new blocker", async () => {
  const { block, take, send, app, resumed, state } = fixture();
  block("books", "books.example.test");
  const first = take("books");
  send({ type: "screen.give", botId, takeoverSeq: first, heldMs: 20, cancel: true });
  await resumed();
  expect(state().cards.books?.status).toBe("withdrawn");
  block("quiz");
  const result = app.dispatch("stale-take", { type: "screen.take", botId, itemId: "books", screen: "tab" });
  if (result.ok) {
    const seq = state().takeOvers[resource]!.seq;
    if (app.dispatch("stale-return", give(seq)).ok) await resumed();
  }
  expect(state().cards.quiz?.close?.answer).toBeUndefined();
});

test("LatestCorrection: the first manager request after Give back includes the final correction exactly once", async () => {
  const { block, take, send, chat, resumed } = fixture();
  block("quiz");
  const seq = take("quiz");
  const earlier = "Use the practice quiz";
  const latest = "Actually, leave the quiz alone";
  chat(earlier);
  chat(latest);
  send(give(seq));
  const heard = await resumed();
  for (const text of [earlier, latest, "finished the browser step"]) {
    expect(heard.join("\n").split(text)).toHaveLength(2);
  }
  expect(heard[0]).toContain(earlier);
  expect(heard[0]).toContain(latest);
  expect(heard[0]!.indexOf(earlier)).toBeLessThan(heard[0]!.indexOf(latest));
  expect(heard[0]).toContain("Do not repeat");
});

test("plain Give back keeps both corrections together and never reports success", async () => {
  const { block, take, send, chat, resumed } = fixture();
  block("quiz");
  const takeoverSeq = take("quiz");
  chat("Continue the practice quiz");
  chat("Wait, only show me the due date");
  send({ type: "screen.give", botId, takeoverSeq, heldMs: 2300, cancel: false });
  const heard = await resumed();
  expect(heard).toHaveLength(1);
  const input = heard[0]!;
  expect(input).toContain("gave it back");
  expect(input).not.toContain("finished the browser step");
  expect(input).toContain("Continue the practice quiz");
  expect(input).toContain("Wait, only show me the due date");
  expect(input.indexOf("Continue the practice quiz")).toBeLessThan(input.indexOf("Wait, only"));
});

test("LatestCorrection: a typed answer during Take over reaches the manager together with the outcome", async () => {
  const { log, block, take, chat, send, resumed } = fixture();
  postCard(
    log,
    botId,
    "destination",
    {
      type: "question",
      prompt: "Which course?",
      options: [
        { key: "A", label: "Biology" },
        { key: "B", label: "Statistics" },
      ],
    },
    { kind: "message" },
  );
  block("quiz");
  const seq = take("quiz");
  chat("Neither. Only check the deadline.");
  send(give(seq));
  const heard = await resumed();
  expect(log.state().cards.destination?.close?.why).toBe("typed");
  expect(heard).toHaveLength(1);
  expect(heard[0]).toContain("Neither. Only check the deadline.");
  expect(heard[0]).toContain("finished the browser step");
});

for (const correction of [false, true]) {
  test(`SameTask: the interrupted signal keeps its origin ${correction ? "with" : "without"} a correction`, async () => {
    const { app, log, take, chat, send, state, resumed, replay } = fixture();
    const origin = { type: "signal", kind: "webhook", signalId: "course-change" } as const;
    await app.runner.send(botId, "Review course changes", null, [], false, undefined, origin);
    const seq = take();
    expect(replay().takeOvers[resource]?.origin).toEqual(origin);
    await until(() => !state().bots.school?.turn);
    if (correction) chat("Only check the new deadline");
    send(give(seq, "stuck"));
    const heard = await resumed();
    expect(heard.filter((text) => text.includes("could not finish the browser step"))).toHaveLength(1);
    const starts = log.since(seq).filter((e) => e.type === "turn.started");
    expect(starts).toMatchObject([{ botId, origin }]);
  });
}

test("CorrectionsInOrder: retrying Stop after a new request cannot discard that request", async () => {
  const { send, take, chat, state, resumed } = fixture();
  take();
  chat("First request");
  send(stop, "stop-first");
  expect(state().bots.school?.queue ?? []).toHaveLength(0);
  if (state().leases[resource]) send({ type: "screen.give", botId, heldMs: 1200, cancel: false });
  expect(await resumed()).toEqual([]);
  take();
  chat("Second request");
  const before = state().bots.school!.queue;
  expect(before).toHaveLength(1);
  send(stop, "stop-first");
  expect(state().bots.school!.queue).toEqual(before);
});

test("BoundReturn: an old takeover cannot report completion to a replacement bot with the same name", async () => {
  const { app, take, send, chat, resumed, state } = fixture();
  chat("Read the quiz instructions");
  expect(state().bots.school?.turn).toBeTruthy();
  const seq = take();
  await until(() => !state().bots.school!.turn);
  send({ type: "bot.delete", botId });
  send(create);
  const before = state().seq;
  const result = app.dispatch("old", give(seq));
  if (result.ok) await resumed();
  const queued = app.log.since(before).filter((e) => e.type === "queue.changed");
  expect({ ok: result.ok, queued }).toEqual({ ok: false, queued: [] });
});

test("StopForgetsWork: the next chat cannot revive a worker stopped during Take over", async () => {
  const { app, take, send, chat, state, resumed } = fixture();
  const task = "Finish the course registration";
  await app.runner.work(botId, { task, workType: "computer" });
  expect(state().bots.school?.works).toHaveLength(1);
  const seq = take();
  await until(() => !state().bots.school!.works?.length);
  send(stop);
  expect(app.dispatch("late", give(seq)).ok).toBe(false);
  if (state().leases[resource]) send({ type: "screen.give", botId, heldMs: 1200, cancel: false });
  expect(await resumed()).toEqual([]);
  chat("Check my reading list");
  const heard = await resumed();
  expect(heard).toHaveLength(1);
  expect(heard[0]).toContain("Check my reading list");
  expect(heard[0]).not.toContain(task);
});

test("OneReturn: a persisted stuck answer drains once after restart and a retry cannot release another takeover", async () => {
  const first = fixture();
  first.block("quiz");
  const seq = first.take("quiz");
  first.send({ type: "bot.update", botId, patch: { paused: true } });
  const back = give(seq, "stuck");
  first.send(back, "return");
  await until(() => !first.state().bots.school?.paused);
  const saved = first.replay();
  expect(saved.bots.school?.queue).toHaveLength(1);
  expect(saved.cards.quiz?.close?.answer).toMatchObject({ type: "handled", outcome: "stuck" });
  await first.close();
  const next = fixture(first.home);
  next.send(back, "return");
  next.send({ type: "bot.update", botId, patch: { paused: false } });
  const heard = await next.resumed();
  expect(heard).toHaveLength(1);
  expect(heard[0]).toContain("different permitted route");
  const current = next.take();
  const through = next.state().seq;
  next.send(back, "return");
  expect(next.app.dispatch("late", back).ok).toBe(false);
  expect(next.log.since(through)).toEqual([]);
  expect(next.replay().takeOvers[resource]?.seq).toBe(current);
});

for (const correction of [true, false]) {
  test(`OneReturn: after a crash before acceptance the manager gets one outcome ${correction ? "with" : "without"} a correction`, async () => {
    const first = fixture();
    first.block("quiz");
    const seq = first.take("quiz");
    const text = "Only verify the quiz result";
    if (correction) first.chat(text);
    first.send(give(seq));
    await first.resumed();
    const events = first.log.since(0);
    const start = events.findIndex((event) => event.type === "turn.started");
    expect(start).toBeGreaterThan(0);
    const home = mkdtempSync(join(tmpdir(), "chitti-handback-replay-"));
    const copy = openEventLog(join(home, "events.sqlite"));
    try {
      copy.importHistory(events.slice(0, start + 1).map(({ seq: _seq, at, ...body }) => ({ body, at })));
    } finally {
      copy.close();
    }
    const next = fixture(home);
    const heard = await next.resumed();
    expect(heard).toEqual([expect.stringContaining("finished the browser step")]);
    if (correction) expect(heard[0]).toContain(text);
  });
}

test("NoConsent: a held approval cannot be answered or converted to permission on Give back", async () => {
  const { app, block, take, send, log, replay, resumed } = fixture();
  block("quiz");
  postCard(
    log,
    botId,
    "payment",
    {
      type: "approval",
      action: "pay",
      title: "Pay the fee?",
      rows: [["Total", "$10"]],
      confirm: "Pay",
      decline: "Cancel",
    },
    { kind: "tool", tool: "approval", turnId: null },
  );
  const seq = take("quiz");
  expect(
    app.dispatch("approve", { type: "card.answer", botId, itemId: "payment", answer: { type: "approve" } }).ok,
  ).toBe(false);
  expect(
    app.dispatch("forged", {
      type: "card.answer",
      botId,
      itemId: "quiz",
      answer: { type: "handled", how: "took-over", heldMs: 0, outcome: "finished" },
    }).ok,
  ).toBe(false);
  send(give(seq));
  const heard = await resumed();
  expect(heard).toHaveLength(1);
  expect(heard[0]).toContain("does not authorize");
  expect(replay().cards.payment?.status).toBe("withdrawn");
  expect(log.approvals(undefined, 10).records).toEqual([]);
  expect(log.approvalRun("payment")).toBeNull();
});

test("BoundReturn: another browser's sequence cannot release a lease or answer a card, and cancel reports no outcome", async () => {
  const { app, block, take, send, log, replay, resumed, state } = fixture();
  send({ ...create, id: "inbox" });
  block("quiz");
  const seq = take("quiz");
  const inbox = take(null, "inbox");
  const through = state().seq;
  expect(app.dispatch("other", give(inbox)).ok).toBe(false);
  expect(app.dispatch("cancel-with-result", { ...give(seq), cancel: true }).ok).toBe(false);
  expect(app.dispatch("missing", { ...give(seq), takeoverSeq: undefined }).ok).toBe(false);
  expect(log.since(through)).toEqual([]);
  send({ type: "screen.give", botId, takeoverSeq: seq, heldMs: 50, cancel: true });
  expect(await resumed()).toEqual([]);
  const saved = replay();
  expect(saved.takeOvers[browserResource("inbox")]?.seq).toBe(inbox);
  expect(saved.cards.quiz?.status).toBe("withdrawn");
  expect(saved.cards.quiz?.close?.answer).toBeUndefined();
  expect(saved.bots.school?.queue).toBeUndefined();
  expect(app.dispatch("late", give(seq)).ok).toBe(false);
});
