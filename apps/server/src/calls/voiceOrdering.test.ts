import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AppState, ChatItemOf, ServerMessage } from "@chitti/core/protocol";
import { applyEvent, emptyState } from "@chitti/core/state.logic";
import { createChitti } from "../app.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import { startHttp } from "../http/server.ts";
import { trustLocal } from "../http/whoIs.ts";
import { reserveTestPort } from "../testFixtures.ts";
import { FakeVoice } from "./fakeVoice.ts";
import type { VoiceHandoff } from "./voice.ts";

const OFFER = "v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=browser offer\r\n";
const RESULT = "Three books are on the reading list.";

const running: { stop: () => void; close: () => Promise<void>; idle: () => boolean }[] = [];
afterEach(async () => {
  for (const r of running.splice(0)) {
    const deadline = Date.now() + 5_000;
    while (!r.idle() && Date.now() < deadline) await new Promise((done) => setTimeout(done, 20));
    r.stop();
    await r.close();
  }
});

function boot() {
  const home = mkdtempSync(join(tmpdir(), "chitti-voice-order-"));
  const reservation = reserveTestPort();
  const port = reservation.port;
  const voice = new FakeVoice();
  const harnesses = { codex: new FakeHarness("codex", 5), claude: new FakeHarness("claude", 5) };
  const chitti = createChitti({
    home,
    toolsBaseUrl: `http://127.0.0.1:${port}`,
    harnesses,
    voice,
    manager: "opus",
    callRingMs: 5_000,
    callWrapUpMs: 40,
  });
  reservation.stop();
  const server = startHttp({
    port,
    host: "127.0.0.1",
    webDist: join(home, "no-web"),
    version: "test",
    chitti,
    whoIs: trustLocal,
  });
  running.push({
    stop: () => server.stop(true),
    close: () => chitti.close(),
    idle: () => Object.values(chitti.log.state().bots).every((b) => !b.turn),
  });
  return { port, chitti, voice, harnesses };
}

async function client(port: number) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  let state: AppState = emptyState();
  const waiters: (() => void)[] = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data)) as ServerMessage;
    if (m.type === "snapshot") state = m.state;
    if (m.type === "event") state = applyEvent(state, m.event);
    for (const w of waiters.splice(0)) w();
  };
  await new Promise((r) => (ws.onopen = r));
  ws.send(JSON.stringify({ type: "hello", after: 0 }));
  let n = 0;
  return {
    send: (command: unknown) =>
      ws.send(JSON.stringify({ type: "command", commandId: `order-cmd-${++n}-${Math.random()}`, command })),
    state: () => state,
    async until(check: (s: AppState) => boolean) {
      const deadline = Date.now() + 10_000;
      while (!check(state)) {
        if (Date.now() > deadline) throw new Error(`timed out; state: ${JSON.stringify(state).slice(-1500)}`);
        await new Promise<void>((r) => {
          waiters.push(r);
          setTimeout(r, 25);
        });
      }
    },
  };
}

const post = (port: number, path: string, body: unknown) =>
  fetch(`http://127.0.0.1:${port}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }).then(async (r) => ({ status: r.status, body: (await r.json()) as Record<string, unknown> }));

const callById = (s: AppState, botId: string, callId: unknown) =>
  s.bots[botId]!.items.find((i): i is ChatItemOf<"call"> => i.kind === "call" && i.id === callId)!;

const botSaid = (s: AppState, botId: string, part: string) =>
  s.bots[botId]!.items.some((i) => i.kind === "bot" && i.text.includes(part));

async function withBot(port: number, botId = "school") {
  const c = await client(port);
  c.send({ type: "bot.create", id: botId, about: "Keeps track of classes.", apps: [] });
  await c.until((s) => Boolean(s.bots[botId]));
  return c;
}

function listener() {
  const answers: string[] = [];
  let released = 0;
  const handoff: VoiceHandoff = {
    respond(text) {
      if (text === null) {
        released++;
        return false;
      }
      answers.push(text);
      return true;
    },
  };
  return { answers, handoff, released: () => released };
}

function gatedWorker(harnesses: ReturnType<typeof boot>["harnesses"], result = RESULT) {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  spyOn(harnesses.codex, "run").mockImplementationOnce(async (request, emit) => {
    emit({ type: "session", session: request.session ?? "worker-session" });
    started.resolve();
    await release.promise;
    emit({ type: "text", itemId: "worker-final", text: result, done: true });
    return { session: request.session ?? "worker-session", status: "completed", error: null };
  });
  return { started: started.promise, release: () => release.resolve() };
}

async function liveCall(port: number, voice: FakeVoice) {
  const reply = await post(port, "/api/calls", { botId: "school", sdp: OFFER });
  expect(reply.body.ok).toBe(true);
  return { callId: String(reply.body.callId), session: `fake-thread-${voice.started.length}` };
}

const currentRequest = (input: string) => input.split("\nCurrent request:\n")[1]?.split("\n")[0] ?? input;

const resultNotes = (voice: FakeVoice) => voice.notes.filter((note) => note.includes(RESULT));

test("a newer unrelated question while a worker runs gets its own answer, and the worker result is relayed once on the same call", async () => {
  const { port, voice, harnesses } = boot();
  const c = await withBot(port);
  const worker = gatedWorker(harnesses);
  const call = await liveCall(port, voice);
  const asked = listener();
  const newer = listener();
  try {
    voice.emit(call.session, {
      type: "said",
      role: "you",
      text: "work: Check the reading list",
      handoff: asked.handoff,
    });
    await worker.started;
    await c.until((s) => botSaid(s, "school", "I'm on it."));
    expect(asked.answers).toEqual([]);
    voice.emit(call.session, {
      type: "said",
      role: "you",
      text: "What is seven times eight?",
      handoff: newer.handoff,
    });
    await c.until((s) => botSaid(s, "school", "seven times eight"));
    expect(newer.answers).toEqual([expect.stringContaining("seven times eight")]);
  } finally {
    worker.release();
  }
  await c.until((s) => !s.bots.school!.turn && botSaid(s, "school", RESULT));
  expect(asked.answers).toEqual([]);
  expect(newer.answers).toHaveLength(1);
  expect(newer.answers[0]).not.toContain(RESULT);
  expect(callById(c.state(), "school", call.callId).done.filter((line) => line.includes(RESULT))).toHaveLength(1);
  expect(resultNotes(voice)).toHaveLength(1);
}, 20_000);

test("a spoken correction steered into the running manager turn owns the worker and gets its result once", async () => {
  const { port, voice, harnesses } = boot();
  const c = await withBot(port);
  const worker = gatedWorker(harnesses);
  const call = await liveCall(port, voice);
  const original = listener();
  const correction = listener();
  const correctionIn = Promise.withResolvers<void>();
  const turnOpen = Promise.withResolvers<void>();
  const steer = spyOn(harnesses.claude, "steer").mockResolvedValueOnce(true);
  spyOn(harnesses.claude, "run").mockImplementationOnce(async (request, emit) => {
    const session = request.session ?? "manager";
    emit({ type: "session", session });
    turnOpen.resolve();
    await correctionIn.promise;
    const res = await fetch(request.tools.url, {
      method: "POST",
      headers: { authorization: `Bearer ${request.tools.token}`, "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "work", arguments: { task: "Check the reading list for chemistry" } },
      }),
    });
    expect(res.status).toBe(200);
    emit({ type: "text", itemId: "plan", text: "Checking chemistry instead.", done: true });
    return { session, status: "completed", error: null };
  });
  try {
    voice.emit(call.session, {
      type: "said",
      role: "you",
      text: "Have a worker check the reading list for physics.",
      handoff: original.handoff,
    });
    await turnOpen.promise;
    voice.emit(call.session, {
      type: "said",
      role: "you",
      text: "No, chemistry, not physics.",
      handoff: correction.handoff,
    });
    await c.until(() => steer.mock.calls.length === 1);
    await Bun.sleep(20);
    correctionIn.resolve();
    await worker.started;
    await c.until((s) => botSaid(s, "school", "Checking chemistry instead."));
    expect(original.released()).toBe(1);
    expect(original.answers).toEqual([]);
    expect(correction.answers).toEqual([]);
  } finally {
    correctionIn.resolve();
    worker.release();
  }
  await c.until((s) => !s.bots.school!.turn && botSaid(s, "school", RESULT));
  expect(original.answers).toEqual([]);
  expect(correction.answers).toEqual([expect.stringContaining(RESULT)]);
  expect(callById(c.state(), "school", call.callId).done.filter((line) => line.includes(RESULT))).toHaveLength(1);
  expect(resultNotes(voice)).toHaveLength(0);
}, 20_000);

test("a newer question steered into a worker-report turn neither steals the report nor loses it from the call", async () => {
  const { port, voice, harnesses } = boot();
  const c = await withBot(port);
  const worker = gatedWorker(harnesses);
  const call = await liveCall(port, voice);
  const asked = listener();
  const newer = listener();
  const managerRun = spyOn(harnesses.claude, "run");
  voice.emit(call.session, { type: "said", role: "you", text: "work: Check the reading list", handoff: asked.handoff });
  await worker.started;
  await c.until((s) => botSaid(s, "school", "I'm on it."));
  const reportOpen = Promise.withResolvers<string>();
  const finishReport = Promise.withResolvers<void>();
  managerRun.mockImplementationOnce(async (request, emit) => {
    const session = request.session ?? "manager";
    emit({ type: "session", session });
    reportOpen.resolve(request.text);
    await finishReport.promise;
    emit({ type: "text", itemId: "report", text: RESULT, done: true });
    return { session, status: "completed", error: null };
  });
  const steer = spyOn(harnesses.claude, "steer").mockResolvedValueOnce(true);
  try {
    worker.release();
    expect(await reportOpen.promise).toContain(RESULT);
    voice.emit(call.session, {
      type: "said",
      role: "you",
      text: "What is seven times eight?",
      handoff: newer.handoff,
    });
    await c.until(() => steer.mock.calls.length === 1);
    await Bun.sleep(20);
  } finally {
    worker.release();
    finishReport.resolve();
  }
  await c.until((s) => !s.bots.school!.turn && botSaid(s, "school", RESULT));
  expect(asked.answers).toEqual([]);
  expect(newer.answers).not.toContain(RESULT);
  expect(callById(c.state(), "school", call.callId).done.filter((line) => line.includes(RESULT))).toHaveLength(1);
}, 20_000);

test("two overlapping requests on one call each reach the manager once and the first never answers the second", async () => {
  const { port, voice, harnesses } = boot();
  const c = await withBot(port);
  const call = await liveCall(port, voice);
  const first = listener();
  const second = listener();
  const steer = spyOn(harnesses.claude, "steer");
  voice.emit(call.session, {
    type: "said",
    role: "you",
    text: "What is due for math tomorrow?",
    handoff: first.handoff,
  });
  voice.emit(call.session, { type: "said", role: "you", text: "Is the lab on Tuesday?", handoff: second.handoff });
  await c.until(
    (s) =>
      !s.bots.school!.turn && botSaid(s, "school", "due for math tomorrow") && botSaid(s, "school", "lab on Tuesday"),
  );
  const requests = [...harnesses.claude.heard, ...steer.mock.calls.map((args) => args[1])].map(currentRequest);
  expect(requests.toSorted()).toEqual(["Is the lab on Tuesday?", "What is due for math tomorrow?"]);
  expect(first.answers).toEqual([]);
  expect(first.released()).toBe(1);
  expect(second.answers).toHaveLength(1);
  expect(second.answers[0]).toContain("lab on Tuesday");
  expect(callById(c.state(), "school", call.callId).done).toEqual([]);
}, 20_000);

test("hanging up while a worker runs releases the waiting reply once and saves the result to chat only", async () => {
  const { port, voice, harnesses } = boot();
  const c = await withBot(port);
  const worker = gatedWorker(harnesses);
  const call = await liveCall(port, voice);
  const asked = listener();
  try {
    voice.emit(call.session, {
      type: "said",
      role: "you",
      text: "work: Check the reading list",
      handoff: asked.handoff,
    });
    await worker.started;
    await c.until((s) => botSaid(s, "school", "I'm on it."));
    c.send({ type: "call.end", botId: "school", callId: call.callId });
    await c.until((s) => !s.bots.school!.call && callById(s, "school", call.callId).status === "ended");
    expect(asked.released()).toBe(1);
  } finally {
    worker.release();
  }
  await c.until((s) => !s.bots.school!.turn && botSaid(s, "school", RESULT));
  expect(asked.answers).toEqual([]);
  expect(asked.released()).toBe(1);
  expect(callById(c.state(), "school", call.callId).done).toEqual([]);
  expect(resultNotes(voice)).toEqual([]);
  expect(voice.stopped).toEqual([call.session]);
}, 20_000);

test("closing and reopening the same bot's call while a worker runs keeps the old result off the new call's answer and record", async () => {
  const { port, voice, harnesses } = boot();
  const c = await withBot(port);
  const worker = gatedWorker(harnesses);
  const first = await liveCall(port, voice);
  const asked = listener();
  const newer = listener();
  let second: Awaited<ReturnType<typeof liveCall>>;
  try {
    voice.emit(first.session, {
      type: "said",
      role: "you",
      text: "work: Check the reading list",
      handoff: asked.handoff,
    });
    await worker.started;
    await c.until((s) => botSaid(s, "school", "I'm on it."));
    c.send({ type: "call.end", botId: "school", callId: first.callId });
    await c.until((s) => !s.bots.school!.call);
    second = await liveCall(port, voice);
    expect(second.callId).not.toBe(first.callId);
    await c.until((s) => s.bots.school!.call?.status === "live");
    voice.emit(second.session, {
      type: "said",
      role: "you",
      text: "What is seven times eight?",
      handoff: newer.handoff,
    });
    await c.until((s) => botSaid(s, "school", "seven times eight"));
    expect(newer.answers).toEqual([expect.stringContaining("seven times eight")]);
  } finally {
    worker.release();
  }
  await c.until((s) => !s.bots.school!.turn && botSaid(s, "school", RESULT));
  expect(asked.answers).toEqual([]);
  expect(newer.answers).toHaveLength(1);
  expect(newer.answers[0]).not.toContain(RESULT);
  expect(callById(c.state(), "school", first.callId).done).toEqual([]);
  expect(callById(c.state(), "school", second!.callId).done).toEqual([]);
}, 20_000);

test("repeated reconnects end each earlier call once and never answer a later call's question with an earlier result", async () => {
  const { port, voice, chitti, harnesses } = boot();
  const c = await withBot(port);
  const worker = gatedWorker(harnesses);
  const first = await liveCall(port, voice);
  const asked = listener();
  const later = listener();
  const calls = [first];
  try {
    voice.emit(first.session, {
      type: "said",
      role: "you",
      text: "work: Check the reading list",
      handoff: asked.handoff,
    });
    await worker.started;
    await c.until((s) => botSaid(s, "school", "I'm on it."));
    for (let i = 0; i < 3; i++) {
      calls.push(await liveCall(port, voice));
      await c.until((s) => s.bots.school!.call?.id === calls.at(-1)!.callId && s.bots.school!.call?.status === "live");
    }
    expect(new Set(calls.map((call) => call.callId)).size).toBe(4);
    const last = calls.at(-1)!;
    voice.emit(last.session, { type: "said", role: "you", text: "Is the lab on Tuesday?", handoff: later.handoff });
    await c.until((s) => botSaid(s, "school", "lab on Tuesday"));
  } finally {
    worker.release();
  }
  await c.until((s) => !s.bots.school!.turn && botSaid(s, "school", RESULT));
  expect(asked.answers).toEqual([]);
  expect(asked.released()).toBe(1);
  expect(later.answers).toEqual([expect.stringContaining("lab on Tuesday")]);
  const ended = chitti.log.ofTypes(["call.ended"], 0).flatMap((e) => (e.type === "call.ended" ? [e.callId] : []));
  expect(ended).toEqual(calls.slice(0, -1).map((call) => call.callId));
  for (const call of calls.slice(0, -1)) expect(callById(c.state(), "school", call.callId).done).toEqual([]);
  expect(callById(c.state(), "school", calls.at(-1)!.callId).done).toEqual([]);
}, 20_000);

test("an interruption while waiting for a worker releases the old reply and the result is relayed once, not as the interruption's answer", async () => {
  const { port, voice, harnesses } = boot();
  const c = await withBot(port);
  const worker = gatedWorker(harnesses);
  const call = await liveCall(port, voice);
  const asked = listener();
  const interruption = listener();
  try {
    voice.emit(call.session, {
      type: "said",
      role: "you",
      text: "work: Check the reading list",
      handoff: asked.handoff,
    });
    await worker.started;
    await c.until((s) => botSaid(s, "school", "I'm on it."));
    voice.emit(call.session, { type: "caption", role: "bot", text: "I'm checking" });
    voice.emit(call.session, { type: "said", role: "you", text: "Hold on.", handoff: interruption.handoff });
    expect(asked.released()).toBe(1);
  } finally {
    worker.release();
  }
  await c.until((s) => !s.bots.school!.turn && botSaid(s, "school", RESULT));
  expect(asked.answers).toEqual([]);
  expect(interruption.answers.filter((text) => text.includes(RESULT))).toEqual([]);
  expect(callById(c.state(), "school", call.callId).done.filter((line) => line.includes(RESULT))).toHaveLength(1);
  expect(resultNotes(voice)).toHaveLength(1);
}, 20_000);
