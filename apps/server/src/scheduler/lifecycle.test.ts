import { expect, onTestFinished, setSystemTime, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Command } from "@chitti/core/protocol";
import { createChitti } from "../app.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import { createScheduler } from "./scheduler.ts";

const at = (day: number, hour: number) => new Date(2026, 11, day, hour).getTime();
const everyDay = { kind: "weekly" as const, days: [0, 1, 2, 3, 4, 5, 6], time: "07:00" };

function fixture() {
  const home = mkdtempSync(join(tmpdir(), "chitti-routine-"));
  setSystemTime(at(1, 6));
  const claude = new FakeHarness("claude", 1);
  const codex = new FakeHarness("codex", 1);
  const open = () =>
    createChitti({
      home,
      sharedSkills: join(home, "skills"),
      toolsBaseUrl: "http://127.0.0.1",
      harnesses: { claude, codex },
    });
  let app = open();
  const scheduler = () => createScheduler({ log: app.log });
  let timer = scheduler();
  onTestFinished(async () => {
    setSystemTime();
    timer.stop();
    await app.close();
    rmSync(home, { recursive: true, force: true });
  });
  const send = (command: Command) => expect(app.dispatch(crypto.randomUUID(), command)).toMatchObject({ ok: true });
  send({ type: "bot.create", id: "school", job: "", apps: [] });
  send({
    type: "routine.add",
    botId: "school",
    title: "Course check",
    prompt: "Check for new grades.",
    schedule: everyDay,
  });
  const routineId = Object.keys(app.log.state().routines)[0]!;
  return {
    get app() {
      return app;
    },
    claude,
    codex,
    send,
    routineId,
    run: () => send({ type: "routine.run", routineId }),
    tick: () => timer.tick(),
    upcoming: () => app.log.state().routines[routineId]!.upcoming,
    history: () => app.routineHistory.list(routineId, null).runs,
    async idle() {
      for (let i = 0; i < 100 && app.runner.isRunning("school"); i++) await Bun.sleep(5);
      expect(app.runner.isRunning("school")).toBe(false);
    },
    async restart() {
      timer.stop();
      await app.close();
      app = open();
      timer = scheduler();
    },
  };
}

test.serial("resuming a routine skips paused slots, even after restart", async () => {
  const f = fixture();
  f.send({ type: "routine.update", routineId: f.routineId, patch: { enabled: false } });
  setSystemTime(at(4, 8));
  f.send({ type: "routine.update", routineId: f.routineId, patch: { enabled: true } });
  await f.restart();
  f.tick();
  await f.idle();
  expect(f.history()).toEqual([]);
  expect(f.upcoming()).toEqual({ kind: "scheduled", at: at(5, 7) });
});

test.serial("resuming a bot and changing the schedule both start at the next future slot", async () => {
  const f = fixture();
  f.send({ type: "bot.update", botId: "school", patch: { paused: true } });
  setSystemTime(at(4, 8));
  f.send({ type: "bot.update", botId: "school", patch: { paused: false } });
  expect(f.upcoming()).toEqual({ kind: "scheduled", at: at(5, 7) });
  setSystemTime(at(6, 10));
  f.send({
    type: "routine.update",
    routineId: f.routineId,
    patch: { schedule: { kind: "monthly", day: 5, time: "09:00" } },
  });
  await f.restart();
  expect(f.upcoming()).toEqual({ kind: "scheduled", at: new Date(2027, 0, 5, 9).getTime() });
});

test.serial("a webhook cannot consume a missed schedule, and downtime yields one catch-up", async () => {
  const f = fixture();
  setSystemTime(at(4, 8));
  const webhookId = crypto.randomUUID();
  f.app.log.append(
    { type: "routine.webhook.set", routineId: f.routineId, webhook: { provider: "generic", id: webhookId } },
    {
      type: "signal.matched",
      signal: {
        source: "webhook",
        id: "webhook:one",
        routineId: f.routineId,
        webhookId,
        title: "Webhook",
        snippet: "",
        at: Date.now(),
      },
      hits: [{ botId: "school", routineIds: [f.routineId] }],
    },
    { type: "signals.ran", botId: "school", routineIds: [f.routineId], signalIds: ["webhook:one"], capped: 0 },
  );
  expect(f.app.log.state().routines[f.routineId]!.lastRunAt).toBe(at(4, 8));
  await f.restart();
  f.tick();
  f.tick();
  await f.idle();
  await f.restart();
  f.tick();
  await f.idle();
  expect(f.history()).toMatchObject([
    { causes: [{ type: "schedule", sourceId: expect.stringMatching(/^schedule:\d+$/) }], outcome: { status: "done" } },
  ]);
  expect(f.upcoming()).toEqual({ kind: "scheduled", at: at(5, 7) });
});

test.serial("Run now coalesces while queued or running and allows a later intentional rerun", async () => {
  const f = fixture();
  f.send({ type: "chat.send", botId: "school", text: "Check my calendar" });
  f.run();
  f.run();
  expect(f.app.log.state().bots.school!.queue?.length).toBe(1);
  await f.idle();
  expect(f.history()).toHaveLength(1);
  f.run();
  f.run();
  await f.idle();
  expect(f.history()).toHaveLength(2);
  expect(f.app.log.ofTypes(["routine.ran"], 0)).toHaveLength(2);
});

test.serial("a queued schedule cannot run old instructions after an edit", async () => {
  const f = fixture();
  f.send({ type: "chat.send", botId: "school", text: "Check my calendar" });
  setSystemTime(at(1, 7));
  f.tick();
  f.send({ type: "routine.update", routineId: f.routineId, patch: { prompt: "Check tomorrow's classes." } });
  await f.idle();
  expect(f.claude.heard).toHaveLength(1);
  expect(f.history()).toEqual([]);
});

test.serial("a routine that ends with [quiet] keeps its working notes out of the chat", async () => {
  const f = fixture();
  f.claude.run = async (request, emit) => {
    f.claude.heard.push(request.text);
    emit({ type: "text", itemId: "note", text: "Already tracked; adding a note.", done: true });
    emit({ type: "step", itemId: "save", step: { kind: "command", title: "Saved the note" } });
    emit({ type: "text", itemId: "end", text: "[quiet]", done: true });
    return { session: "grades", status: "completed", error: null };
  };
  f.run();
  await f.idle();
  const items = f.app.log.state().bots.school!.items;
  expect(items.filter((i) => i.kind === "bot")).toEqual([]);
  expect(items.flatMap((i) => (i.kind === "steps" ? i.steps.map(({ title }) => title) : []))).toEqual([
    "Saved the note",
    "Already tracked; adding a note.",
  ]);
  expect(f.history()[0]?.outcome).toMatchObject({
    status: "done",
    reason: "The bot finished without posting a message.",
  });
});

test.serial("quiet is a successful check without a message, and a failed attempt stays failed", async () => {
  const f = fixture();
  let fail = true;
  for (const harness of [f.claude, f.codex])
    harness.run = async (request, emit) => {
      harness.heard.push(request.text);
      emit({ type: "step", itemId: "check", step: { kind: "think", title: "Checked grades" } });
      emit({ type: "text", itemId: "no-change", text: "[quiet]", done: true });
      return { session: "grades", status: fail ? "failed" : "completed", error: fail ? "failed" : null };
    };
  f.run();
  await f.idle();
  expect(f.history()[0]?.outcome?.status).toBe("failed");
  expect(Object.keys(f.app.log.state().failedRuns ?? {})).toEqual([f.history()[0]!.id]);
  fail = false;
  setSystemTime(at(1, 7));
  f.tick();
  await f.idle();
  expect(f.claude.heard[0]).not.toContain("[quiet]");
  expect(f.claude.heard[1]).toContain("[quiet]");
  expect(f.app.log.state().bots.school!.items.filter((i) => i.kind === "bot")).toEqual([]);
  expect(f.app.log.state().failedRuns).toEqual({});
  await f.restart();
  expect(f.history().map((run) => run.outcome?.reason)).toEqual([
    "The bot finished without posting a message.",
    "The model call failed.",
  ]);
});

test.serial("one waiting request survives a restart across several missed slots", async () => {
  const f = fixture();
  for (const harness of [f.claude, f.codex])
    harness.limitsValue = { harness: harness.name, windows: [], blocked: true, at: Date.now(), resetsAt: at(3, 8) };
  await f.app.runner.refreshLimits();
  setSystemTime(at(1, 7));
  f.tick();
  setSystemTime(at(2, 7));
  f.tick();
  f.run();
  expect(f.history()).toEqual([]);
  expect(f.app.log.state().bots.school!.queue).toHaveLength(1);
  for (const harness of [f.claude, f.codex]) harness.limitsValue = null;
  setSystemTime(at(4, 8));
  await f.restart();
  await f.idle();
  f.tick();
  await f.idle();
  expect(f.history()).toMatchObject([
    { startedAt: at(4, 8), outcome: { status: "done", reason: "The bot finished the run." } },
  ]);
  expect(f.upcoming()).toEqual({ kind: "scheduled", at: at(5, 7) });
  expect(f.app.log.ofTypes(["routine.ran"], 0)).toHaveLength(1);
});

test.serial("pausing one queued routine preserves the other routine on the same bot", async () => {
  const f = fixture();
  f.send({
    type: "routine.add",
    botId: "school",
    title: "Attendance",
    prompt: "Check attendance.",
    schedule: everyDay,
  });
  const other = Object.keys(f.app.log.state().routines).find((id) => id !== f.routineId)!;
  f.send({ type: "chat.send", botId: "school", text: "Check my calendar" });
  f.run();
  f.send({ type: "routine.run", routineId: other });
  f.send({ type: "routine.update", routineId: f.routineId, patch: { enabled: false } });
  await f.idle();
  expect(f.history()).toEqual([]);
  expect(f.app.routineHistory.list(other, null).runs).toMatchObject([
    { title: "Attendance", outcome: { status: "done" } },
  ]);
});

test.serial("Run now on a disabled routine survives enabling it and replaying its command", async () => {
  const f = fixture();
  const { routineId } = f;
  f.send({ type: "routine.update", routineId, patch: { enabled: false } });
  f.send({ type: "chat.send", botId: "school", text: "Check my calendar" });
  const run = () =>
    expect(f.app.dispatch("manual-check", { type: "routine.run", routineId })).toMatchObject({ ok: true });
  run();
  f.send({ type: "routine.update", routineId, patch: { enabled: true } });
  await f.idle();
  const request = f.app.log.ofTypes(["routine.ran"], 0)[0]!;
  expect(f.history()).toMatchObject([{ causes: [{ type: "schedule", sourceId: `manual:${request.seq}` }] }]);
  await f.restart();
  run();
  await f.idle();
  expect(f.history()).toHaveLength(1);
});
