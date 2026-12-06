import { expect } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { activity } from "@chitti/core/chat.logic";
import type { AppState, Handoff, ServerMessage } from "@chitti/core/protocol";
import { applyEvent, emptyState, summarize } from "@chitti/core/state.logic";
import { createChitti } from "../app.ts";
import { openEventLog } from "../events/eventLog.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import { startHttp } from "../http/server.ts";
import { trustLocal } from "../http/whoIs.ts";
import { afterConcurrentTest, reserveTestPort, concurrentTest as test } from "../testFixtures.ts";
import { closedText, nudgeText } from "./handoffTools.ts";

function boot(opusMs = 5, home = mkdtempSync(join(tmpdir(), "chitti-handoff-app-")), opusStopMs = 0) {
  const reservation = reserveTestPort();
  const port = reservation.port;
  const harnesses = { codex: new FakeHarness("codex", 5), claude: new FakeHarness("claude", opusMs, opusStopMs) };
  const chitti = createChitti({ home, toolsBaseUrl: `http://127.0.0.1:${port}`, harnesses });
  reservation.stop();
  const server = startHttp({
    port,
    host: "127.0.0.1",
    webDist: join(home, "no-web"),
    version: "test",
    chitti,
    whoIs: trustLocal,
  });
  afterConcurrentTest(async () => {
    server.stop(true);
    await chitti.close();
  });
  return { port, chitti, heard: () => [...harnesses.codex.heard, ...harnesses.claude.heard] };
}

async function client(port: number) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  let state: AppState = emptyState();
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data)) as ServerMessage;
    if (m.type === "snapshot") state = m.state;
    if (m.type === "event") state = applyEvent(state, m.event);
  };
  await new Promise((r) => (ws.onopen = r));
  ws.send(JSON.stringify({ type: "hello", after: 0 }));
  let n = 0;
  return {
    send: (command: unknown) =>
      ws.send(JSON.stringify({ type: "command", commandId: `handoff-${++n}-${Math.random()}`, command })),
    state: () => state,
    async until(check: (s: AppState) => boolean, what: string) {
      const deadline = Date.now() + 10_000;
      while (!check(state)) {
        if (Date.now() > deadline) throw new Error(`timed out waiting: ${what}`);
        await Bun.sleep(10);
      }
    },
    close: () => ws.close(),
  };
}

async function team(port: number) {
  const c = await client(port);
  for (const id of ["errands", "school"]) c.send({ type: "bot.create", id, about: "", apps: ["plugin.handoff"] });
  await c.until((s) => Boolean(s.bots.errands && s.bots.school), "bots");
  c.send({ type: "plugin.set", plugin: "handoff", on: true });
  await c.until((s) => Boolean(s.plugins.handoff), "plugin on");
  return c;
}

const saidBy = (s: AppState, botId: string) =>
  s.bots[botId]!.items.flatMap((i) => (i.kind === "bot" ? [i.text] : [])).join("\n");
const idle = (s: AppState) => !s.bots.errands!.turn && !s.bots.school!.turn;
const lines = (s: AppState, botId: string) =>
  s.bots[botId]!.items.flatMap((i) => (i.kind === "note" && i.handoff ? [{ text: i.text, ...i.handoff }] : []));

test("school's turn ends without reply_bot: it's reminded once, answers, and errands gets the answer", async () => {
  const { port, chitti, heard } = boot();
  const c = await team(port);
  c.send({ type: "chat.send", botId: "errands", text: "handoff: school | late: when is the quiz?" });
  await c.until((s) => Object.values(s.handoffs).some((h) => h.answer), "school answered");
  await c.until(idle, "both done");

  const h = Object.values(c.state().handoffs)[0]!;
  expect(h).toMatchObject({ answer: "(claude) Done late: late: when is the quiz?", closed: null });
  expect(h.nudgedAt).toBeNumber();
  expect(heard().filter((t) => t.includes(nudgeText(h)))).toHaveLength(1);
  expect(saidBy(c.state(), "errands")).toContain(`[school] Answer to your handoff ${h.id}`);
  expect(lines(c.state(), "errands")).toEqual([
    expect.objectContaining({
      role: "asked",
      answered: true,
      text: "school answered: (claude) Done late: late: when is the quiz?",
    }),
  ]);
  expect(chitti.log.ofTypes(["handoff.closed"], 0)).toEqual([]);
  c.close();
});

test("school's second turn also ends without reply_bot: the handoff closes as didn't answer and errands is told", async () => {
  const { port, chitti, heard } = boot();
  const c = await team(port);
  c.send({ type: "chat.send", botId: "errands", text: "handoff: school | silent: when is the quiz?" });
  await c.until((s) => Object.values(s.handoffs).some((h) => h.closed), "closed");
  await c.until(idle, "both done");

  const h = Object.values(c.state().handoffs)[0]!;
  expect(h).toMatchObject({ answer: null, closed: "unanswered" });
  expect(heard().filter((t) => t.includes(nudgeText(h)))).toHaveLength(1);
  expect(saidBy(c.state(), "errands")).toContain(closedText(h, "unanswered"));
  expect(lines(c.state(), "errands")).toEqual([
    expect.objectContaining({
      role: "asked",
      answered: false,
      closed: "unanswered",
      text: "school didn't answer: silent: when is the quiz?",
    }),
  ]);
  expect(lines(c.state(), "school")).toEqual([
    expect.objectContaining({ role: "helped", closed: "unanswered", text: "Didn't answer errands" }),
  ]);
  const errands = c.state().bots.errands!;
  expect(activity(errands, false)).toBeNull();
  expect(summarize(errands).line).not.toContain("Talking to");
  expect(chitti.log.ofTypes(["handoff.nudged", "handoff.closed"], 0).map((e) => e.type)).toEqual([
    "handoff.nudged",
    "handoff.closed",
  ]);
  c.close();
});

test("he presses Stop on school: no reminder, the handoff closes at once, and errands hears he stopped school", async () => {
  const { port, heard } = boot(300);
  const c = await team(port);
  c.send({ type: "chat.send", botId: "errands", text: "handoff: school | when is the quiz?" });
  await c.until((s) => Object.keys(s.handoffs).length === 1 && Boolean(s.bots.school!.turn), "school working");
  c.send({ type: "turn.stop", botId: "school" });
  await c.until((s) => Object.values(s.handoffs)[0]!.closed === "stopped", "closed");
  await c.until(idle, "both done");

  const h = Object.values(c.state().handoffs)[0]!;
  expect(h).toMatchObject({ answer: null, nudgedAt: null, closed: "stopped" });
  expect(heard().some((t) => t.includes(`You haven't answered handoff ${h.id}`))).toBe(false);
  expect(saidBy(c.state(), "errands")).toContain(closedText(h, "stopped"));
  expect(lines(c.state(), "errands")).toEqual([
    expect.objectContaining({ role: "asked", closed: "stopped", text: "school didn't answer: when is the quiz?" }),
  ]);
  c.close();
});

test("BotCanStillAsk: three closed questions don't use up the limit, so a fourth ask goes through", async () => {
  const { port } = boot(150);
  const c = await team(port);
  for (let n = 1; n <= 3; n++) {
    c.send({ type: "chat.send", botId: "errands", text: `handoff: school | question ${n}` });
    await c.until((s) => Object.keys(s.handoffs).length === n && Boolean(s.bots.school!.turn), `asked ${n}`);
    c.send({ type: "turn.stop", botId: "school" });
    await c.until((s) => Object.values(s.handoffs).every((h) => h.closed === "stopped"), `closed ${n}`);
    await c.until(idle, `done ${n}`);
  }
  c.send({ type: "chat.send", botId: "errands", text: "handoff: school | question 4" });
  await c.until((s) => Object.keys(s.handoffs).length === 4, "fourth asked");
  const fourth = Object.values(c.state().handoffs).find((h) => h.task === "question 4")!;
  await c.until((s) => s.handoffs[fourth.id]!.answer !== null, "fourth answered");
  await c.until(idle, "both done");
  const said = c
    .state()
    .bots.errands!.items.filter((i) => i.kind === "bot")
    .map((i) => (i.kind === "bot" ? i.text : ""));
  expect(said.some((t) => t.includes("already have 3"))).toBe(false);
  c.close();
});

test("a handoff left open from before this fix is followed up when Chitti starts", async () => {
  const home = mkdtempSync(join(tmpdir(), "chitti-handoff-old-"));
  const old = openEventLog(join(home, "events.sqlite"));
  for (const id of ["errands", "school"])
    old.append({
      type: "bot.created",
      bot: { id, color: "blue", blob: 0, about: "", task: "", apps: ["plugin.handoff"], skills: [], createdAt: 0 },
    });
  old.append({ type: "plugin.set", plugin: "handoff", on: true });
  old.append({ type: "handoff.asked", handoff: { id: "h-old", from: "errands", to: "school", task: "old question" } });
  old.close();

  const { port, chitti, heard } = boot(5, home);
  const h = chitti.log.state().handoffs["h-old"]!;
  expect(h).toMatchObject({ answer: null, closed: null, nudgedAt: expect.any(Number) });
  const c = await client(port);
  await c.until((s) => s.handoffs["h-old"]?.answer != null, "school answered");
  await c.until(idle, "both done");
  expect(heard().filter((t) => t.includes(nudgeText(h)))).toHaveLength(1);
  expect(saidBy(c.state(), "errands")).toContain("[school] Answer to your handoff h-old");
  c.close();
});

function pausedSchool(handoff: { id: string; task: string }, waiting: (h: Handoff) => string, nudged: boolean) {
  const home = mkdtempSync(join(tmpdir(), "chitti-handoff-paused-"));
  const old = openEventLog(join(home, "events.sqlite"));
  for (const id of ["errands", "school"])
    old.append({
      type: "bot.created",
      bot: { id, color: "blue", blob: 0, about: "", task: "", apps: ["plugin.handoff"], skills: [], createdAt: 0 },
    });
  old.append({ type: "plugin.set", plugin: "handoff", on: true });
  old.append({ type: "handoff.asked", handoff: { ...handoff, from: "errands", to: "school" } });
  if (nudged) old.append({ type: "handoff.nudged", handoffId: handoff.id });
  old.append({ type: "bot.paused", botId: "school", reason: "Waiting for you to finish on the Mac" });
  old.append({
    type: "queue.changed",
    botId: "school",
    queue: [{ text: waiting(old.state().handoffs[handoff.id]!), itemId: null, images: [] }],
  });
  old.close();
  return home;
}

test("ReminderGetsATurn: school paused with its reminder waiting, Chitti restarts: school gets a turn with the reminder before errands hears it didn't answer", async () => {
  const home = pausedSchool({ id: "h-paused", task: "late: when is the quiz?" }, nudgeText, true);

  const { port, chitti } = boot(5, home);
  expect(chitti.log.state().handoffs["h-paused"]).toMatchObject({ answer: null, closed: null });
  const c = await client(port);
  await c.until((s) => s.handoffs["h-paused"]?.answer != null || s.handoffs["h-paused"]?.closed != null, "followed up");
  await c.until(idle, "both done");

  expect(c.state().handoffs["h-paused"]).toMatchObject({
    answer: "(claude) Done late: late: when is the quiz?",
    closed: null,
  });
  expect(saidBy(c.state(), "errands")).toContain("[school] Answer to your handoff h-paused");
  expect(chitti.log.ofTypes(["handoff.closed"], 0)).toEqual([]);
  c.close();
});

test("school paused with errands' question waiting, Chitti restarts: school starts on the question and isn't reminded before its turn ends", async () => {
  const ask = (h: Handoff) => `[from errands, handoff ${h.id}] ${h.task}`;
  const home = pausedSchool({ id: "h-asked", task: "when is the quiz?" }, ask, false);

  const { port, chitti, heard } = boot(5, home);
  expect(chitti.log.state().handoffs["h-asked"]).toMatchObject({ nudgedAt: null, closed: null });
  const c = await client(port);
  await c.until((s) => s.handoffs["h-asked"]?.answer != null, "school answered");
  await c.until(idle, "both done");

  expect(c.state().handoffs["h-asked"]).toMatchObject({ answer: "(claude) Done: when is the quiz?", nudgedAt: null });
  expect(heard().some((t) => t.includes("You haven't answered handoff h-asked"))).toBe(false);
  c.close();
});

test("ReminderAfterQuestion: errands asks while school is paused mid-turn, and that turn ends: school isn't reminded until a turn of its own has had the question", async () => {
  const { port, heard } = boot(5, undefined, 1_000);
  const c = await team(port);
  c.send({ type: "chat.send", botId: "school", text: "browse: 30s" });
  await c.until(
    (s) => s.bots.school!.items.some((i) => i.kind === "card" && i.card.type === "watch" && i.answer === null),
    "school browsing",
  );
  c.send({ type: "screen.take", botId: "school", itemId: null, screen: "tab" });
  await c.until((s) => Boolean(s.bots.school!.paused), "school paused");
  c.send({ type: "chat.send", botId: "errands", text: "handoff: school | when is the quiz?" });
  await c.until((s) => s.bots.school!.queue?.length === 1, "question waiting for school");
  expect(c.state().bots.school!.turn).not.toBeNull();
  await c.until((s) => !s.bots.school!.turn, "school's paused turn ended");
  const h = Object.values(c.state().handoffs)[0]!;
  expect(h).toMatchObject({ answer: null, nudgedAt: null, closed: null });

  c.send({ type: "screen.give", botId: "school", heldMs: 1000 });
  await c.until((s) => s.handoffs[h.id]?.answer != null, "school answered");
  await c.until(idle, "both done");
  expect(c.state().handoffs[h.id]).toMatchObject({ answer: "(claude) Done: when is the quiz?", nudgedAt: null });
  expect(heard().some((t) => t.includes(`You haven't answered handoff ${h.id}`))).toBe(false);
  c.close();
}, 20_000);
