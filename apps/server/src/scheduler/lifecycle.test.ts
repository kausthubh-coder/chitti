import { expect, onTestFinished, setSystemTime, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Command, Schedule } from "@chitti/core/protocol";
import { createChitti } from "../app.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import { createScheduler } from "./scheduler.ts";

const at = (day: number, hour: number) => new Date(2026, 11, day, hour).getTime();
const everyDay = { kind: "weekly" as const, days: [0, 1, 2, 3, 4, 5, 6], time: "07:00" };

function fixture(schedule: Schedule = everyDay) {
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
    schedule,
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

const minuteOf = (day: number, hour: number, minute: number) => at(day, hour) + minute * 60_000;
const reminder = { kind: "once" as const, at: "2026-12-01T15:00" };
const hourly = { kind: "every" as const, minutes: 60 };

test.serial("a one-time routine runs once, ends itself and stays finished after a restart", async () => {
  const f = fixture(reminder);
  expect(f.upcoming()).toEqual({ kind: "scheduled", at: at(1, 15) });
  setSystemTime(at(1, 15) - 1);
  f.tick();
  expect(f.history()).toEqual([]);
  setSystemTime(at(1, 15));
  f.tick();
  f.tick();
  await f.idle();
  expect(f.claude.heard[0]).toContain("It runs only once and was set for Tue, Dec 1, 2026 at 3:00 PM");
  expect(f.claude.heard[0]).not.toContain("[quiet]");
  expect(f.upcoming()).toEqual({ kind: "finished" });
  setSystemTime(at(3, 15));
  f.tick();
  await f.restart();
  f.tick();
  await f.idle();
  expect(f.history()).toMatchObject([{ startedAt: at(1, 15), outcome: { status: "done" } }]);
  expect(f.upcoming()).toEqual({ kind: "finished" });
  expect(f.app.log.state().routines[f.routineId]).toBeDefined();
});

test.serial("a reminder missed while the Mac was off runs once, late, and is told when it was due", async () => {
  const f = fixture(reminder);
  setSystemTime(at(3, 9));
  await f.restart();
  f.tick();
  f.tick();
  await f.idle();
  f.tick();
  await f.idle();
  expect(f.history()).toMatchObject([{ startedAt: at(3, 9) }]);
  expect(f.claude.heard[0]).toContain("say when it was due");
});

test.serial("a one-time routine does not run again when the Mac moves west", async () => {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  onTestFinished(() => {
    process.env.TZ = zone;
  });
  process.env.TZ = "America/New_York";
  const f = fixture(reminder);
  setSystemTime(at(1, 15));
  f.tick();
  await f.idle();
  process.env.TZ = "America/Los_Angeles";
  await f.restart();
  setSystemTime(at(2, 0));
  f.tick();
  await f.idle();
  expect(f.history()).toHaveLength(1);
});

test.serial("editing a waiting reminder's name does not lose it", async () => {
  const f = fixture(reminder);
  f.send({ type: "chat.send", botId: "school", text: "Check my calendar" });
  setSystemTime(at(1, 15));
  f.tick();
  f.send({ type: "routine.update", routineId: f.routineId, patch: { prompt: "Call the registrar." } });
  await f.idle();
  expect(f.history()).toEqual([]);
  expect(f.upcoming()).toEqual({ kind: "scheduled", at: at(1, 15) });
  f.tick();
  await f.idle();
  expect(f.history()).toHaveLength(1);
  expect(f.claude.heard.at(-1)).toContain("Call the registrar.");
  expect(f.upcoming()).toEqual({ kind: "finished" });
});

test.serial("Run now before its time leaves a one-time routine waiting", async () => {
  const f = fixture(reminder);
  f.run();
  await f.idle();
  expect(f.history()).toHaveLength(1);
  expect(f.upcoming()).toEqual({ kind: "scheduled", at: at(1, 15) });
  setSystemTime(at(1, 15));
  f.tick();
  await f.idle();
  expect(f.history()).toHaveLength(2);
  expect(f.upcoming()).toEqual({ kind: "finished" });
});

test.serial("a time in the past is refused, and a later one starts a finished routine again", async () => {
  const f = fixture(reminder);
  const { routineId } = f;
  const change = (patch: Extract<Command, { type: "routine.update" }>["patch"]) =>
    f.app.dispatch(crypto.randomUUID(), { type: "routine.update", routineId, patch });
  const refused = { ok: false, error: "That time has passed. Pick a later one." };
  setSystemTime(at(1, 15));
  f.tick();
  await f.idle();
  expect(change({ schedule: { kind: "once", at: "2026-12-01T14:00" } })).toMatchObject(refused);
  expect(
    f.app.dispatch(crypto.randomUUID(), {
      type: "routine.add",
      botId: "school",
      title: "Late",
      prompt: "x",
      schedule: { kind: "once", at: "2026-12-01T14:00" },
    }),
  ).toMatchObject(refused);
  expect(f.upcoming()).toEqual({ kind: "finished" });
  expect(change({ title: "Grades reminder", schedule: reminder })).toMatchObject({ ok: true });
  expect(change({ schedule: { kind: "once", at: "2026-12-02T09:00" } })).toMatchObject({ ok: true });
  expect(f.upcoming()).toEqual({ kind: "scheduled", at: at(2, 9) });
  setSystemTime(at(2, 9));
  f.tick();
  await f.idle();
  expect(f.history()).toHaveLength(2);
});

test.serial("a reminder whose time passes while paused is missed, and can't be turned on until it moves", async () => {
  const f = fixture(reminder);
  const { routineId } = f;
  f.send({ type: "routine.update", routineId, patch: { enabled: false } });
  setSystemTime(at(2, 9));
  expect(
    f.app.dispatch(crypto.randomUUID(), { type: "routine.update", routineId, patch: { enabled: true } }),
  ).toMatchObject({ ok: false, error: "That time has passed. Pick a later one." });
  f.send({
    type: "routine.update",
    routineId,
    patch: { enabled: true, schedule: { kind: "once", at: "2026-12-02T10:00" } },
  });
  f.send({ type: "bot.update", botId: "school", patch: { paused: true } });
  expect(f.upcoming()).toBeNull();
  setSystemTime(at(2, 11));
  f.send({ type: "bot.update", botId: "school", patch: { paused: false } });
  f.tick();
  await f.idle();
  expect(f.upcoming()).toEqual({ kind: "missed" });
  expect(f.history()).toEqual([]);
});

test.serial("an hourly routine stays on its own minute however late each check is", async () => {
  const f = fixture(hourly);
  f.claude.run = async (request, emit) => {
    f.claude.heard.push(request.text);
    emit({ type: "text", itemId: "end", text: "[quiet]", done: true });
    return { session: "grades", status: "completed", error: null };
  };
  for (let hour = 7; hour < 13; hour++) {
    expect(f.upcoming()).toEqual({ kind: "scheduled", at: at(1, hour) });
    setSystemTime(at(1, hour) + 29_000);
    f.tick();
    await f.idle();
  }
  expect(f.history()).toHaveLength(6);
  expect(f.claude.heard[0]).toContain(`routine.update, routineId ${f.routineId} and enabled false`);
  expect(f.claude.heard[0]).toContain("[quiet]");
});

test.serial("six hours with the Mac off give an hourly routine one late run, not a burst", async () => {
  const f = fixture(hourly);
  setSystemTime(minuteOf(1, 12, 50));
  await f.restart();
  f.tick();
  await f.idle();
  f.tick();
  await f.idle();
  expect(f.history()).toMatchObject([{ startedAt: minuteOf(1, 12, 50) }]);
  expect(f.upcoming()).toEqual({ kind: "scheduled", at: at(1, 14) });
  setSystemTime(at(1, 13));
  f.tick();
  await f.idle();
  expect(f.history()).toHaveLength(1);
});

test.serial("times that come while a repeating run is still going are skipped, not saved up", async () => {
  const f = fixture(hourly);
  const waiting = Promise.withResolvers<void>();
  f.claude.run = async (_request, emit) => {
    await waiting.promise;
    emit({ type: "text", itemId: "end", text: "No grades yet.", done: true });
    return { session: "grades", status: "completed", error: null };
  };
  setSystemTime(at(1, 7));
  f.tick();
  for (const hour of [8, 9]) {
    setSystemTime(at(1, hour));
    f.tick();
    f.tick();
  }
  expect(f.app.log.ofTypes(["routine.skipped"], 0)).toHaveLength(2);
  setSystemTime(minuteOf(1, 9, 20));
  waiting.resolve();
  await f.idle();
  f.tick();
  await f.idle();
  expect(f.history()).toHaveLength(1);
  expect(f.upcoming()).toEqual({ kind: "scheduled", at: at(1, 10) });
  await f.restart();
  expect(f.upcoming()).toEqual({ kind: "scheduled", at: at(1, 10) });
});

test.serial("a repeating routine stops at its end, and a new end keeps its minute", async () => {
  const f = fixture({ ...hourly, until: "2026-12-01T08:30" });
  for (const hour of [7, 8]) {
    setSystemTime(at(1, hour));
    f.tick();
    await f.idle();
  }
  expect(f.upcoming()).toEqual({ kind: "finished" });
  setSystemTime(minuteOf(1, 10, 10));
  f.tick();
  await f.idle();
  expect(f.history()).toHaveLength(2);
  f.send({
    type: "routine.update",
    routineId: f.routineId,
    patch: { schedule: { ...hourly, until: "2026-12-01T12:00" } },
  });
  expect(f.upcoming()).toEqual({ kind: "scheduled", at: at(1, 11) });
  f.send({ type: "routine.update", routineId: f.routineId, patch: { schedule: { kind: "every", minutes: 30 } } });
  expect(f.upcoming()).toEqual({ kind: "scheduled", at: minuteOf(1, 10, 40) });
});

test.serial("turning a repeating routine off ends it for good", async () => {
  const f = fixture(hourly);
  f.send({ type: "routine.update", routineId: f.routineId, patch: { enabled: false } });
  setSystemTime(at(2, 9));
  f.tick();
  await f.restart();
  f.tick();
  await f.idle();
  expect(f.history()).toEqual([]);
  expect(f.upcoming()).toBeNull();
});

test.serial("opening an older log again adds nothing and shows the same routines", async () => {
  const f = fixture();
  setSystemTime(at(1, 7));
  f.tick();
  await f.idle();
  const written = () => f.app.log.ofTypes(["routine.upcoming", "routine.skipped", "routine.ran"], 0);
  const { routines } = f.app.log.state();
  const before = written();
  await f.restart();
  await f.restart();
  expect(f.app.log.state().routines).toEqual(routines);
  expect(written()).toEqual(before);
});
