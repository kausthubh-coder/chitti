import { Database } from "bun:sqlite";
import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AppState, type ChatItemOf, ChittiEvent, type ServerMessage } from "@chitti/core/protocol";
import { applyEvent, emptyState, summarize } from "@chitti/core/state.logic";
import { createChitti } from "../app.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import { startHttp } from "../http/server.ts";
import { trustLocal } from "../http/whoIs.ts";
import { reserveTestPort } from "../testFixtures.ts";
import { phoneOn } from "./callFixture.ts";
import { elevenLabsKey } from "./elevenLabsKey.ts";
import { FakeVoice } from "./fakeVoice.ts";
import { LONGEST_WAIT_MS } from "./floor.logic.ts";
import type { Voice } from "./voice.ts";
import { createVoices } from "./voices.ts";

const running: { stop: () => void; close: () => Promise<void>; idle: () => boolean }[] = [];
afterEach(async () => {
  for (const r of running.splice(0)) {
    const deadline = Date.now() + 5_000;
    while (!r.idle() && Date.now() < deadline) await new Promise((done) => setTimeout(done, 20));
    r.stop();
    await r.close();
  }
});

function boot(
  voices: Voice[] = [new FakeVoice()],
  ringMs = 5_000,
  home = mkdtempSync(join(tmpdir(), "chitti-calls-")),
  callJoinMs: number | undefined = 100,
) {
  const reservation = reserveTestPort();
  const port = reservation.port;
  const harnesses = { codex: new FakeHarness("codex", 5), claude: new FakeHarness("claude", 5) };
  const chitti = createChitti({
    home,
    toolsBaseUrl: `http://127.0.0.1:${port}`,
    harnesses,
    voices: createVoices(() => voices),
    callKey: elevenLabsKey({ read: async () => null, write: async () => {}, clear: async () => {} }),
    callRingMs: ringMs,
    callAwayMs: 1_500,
    callJoinMs,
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
  return { port, chitti, voice: voices[0] as FakeVoice, harnesses, home };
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
      ws.send(JSON.stringify({ type: "command", commandId: `call-cmd-${++n}-${Math.random()}`, command })),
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

const callOf = (s: AppState, botId: string) =>
  s.bots[botId]!.items.findLast((i): i is ChatItemOf<"call"> => i.kind === "call")!;

async function withBot(port: number, botId = "school") {
  const c = await client(port);
  c.send({ type: "bot.create", id: botId, job: "Keeps track of classes.", apps: [] });
  await c.until((s) => Boolean(s.bots[botId]));
  return c;
}

async function solAsks(
  port: number,
  chitti: ReturnType<typeof boot>["chitti"],
  botId: string,
  args: unknown,
  name = "confirm_action",
) {
  const { url, token } = chitti.gateway.endpoint(botId, "worker");
  const res = await fetch(url.replace(/^http:\/\/127\.0\.0\.1:\d+/, `http://127.0.0.1:${port}`), {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  return res.json();
}

const settle = (ms = 60) => new Promise((r) => setTimeout(r, ms));

async function until(check: () => unknown, what = String(check)) {
  const deadline = Date.now() + 10_000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await settle(10);
  }
}

type Phone = Awaited<ReturnType<typeof phoneOn>>;

async function calling(port: number, voice: FakeVoice, assistant?: unknown) {
  const { body } = await post(port, "/api/calls", { botId: "school", ...(assistant ? { assistant } : {}) });
  expect(body.ok).toBe(true);
  const phone = await phoneOn(port, body.callId);
  if (!assistant) await until(() => voice.said.length === 1 && phone.state() === "listening", "the greeting");
  return { callId: body.callId as string, phone };
}

async function says(voice: FakeVoice, phone: Phone, text: string) {
  const { heard } = voice;
  phone.talk();
  await until(() => voice.heard > heard, "his voice to arrive");
  voice.hears(text);
}

const asked = (s: AppState) => s.bots.school!.items.flatMap((i) => (i.kind === "user" ? [i.text] : []));
const replied = (s: AppState) => !s.bots.school!.turn && s.bots.school!.items.some((i) => i.kind === "bot");
const lines = (s: AppState) => callOf(s, "school").lines.map((l) => [l.role, l.text]);

test("he calls a bot: it greets him, a request it hands off reaches the manager once in his words, and the result is said", async () => {
  const { port, voice, harnesses } = boot();
  const c = await withBot(port);
  const { callId, phone } = await calling(port, voice);
  await c.until((s) => callOf(s, "school")?.status === "live");
  expect(summarize(c.state().bots.school!)).toMatchObject({ status: "work", line: "On a call" });
  expect(voice.said).toEqual(["Hey, it's school."]);
  expect(phone.audio).toBeGreaterThan(0);

  await says(voice, phone, "When is PS4 due?");
  voice.emit({ type: "handoff", request: "Find when PS4 is due." });
  voice.emit({ type: "handoff", request: "Find when PS4 is due." });
  await c.until(replied);
  await until(() => voice.said.length === 2, "the result");

  expect(harnesses.claude.heard).toHaveLength(1);
  expect(harnesses.claude.heard[0]).toContain("[Call] He said this out loud on a call with you.");
  expect(harnesses.claude.heard[0]).toContain("What he means, in short: Find when PS4 is due.");
  expect(harnesses.claude.heard[0]).toEndWith("\n\nWhen is PS4 due?");
  expect(asked(c.state())).toEqual(["When is PS4 due?"]);
  expect(c.state().bots.school!.items.find((i) => i.kind === "user")).toMatchObject({ spoken: true });
  const reply = c.state().bots.school!.items.find((i) => i.kind === "bot")!;
  expect(reply.kind === "bot" && reply.text).toContain("When is PS4 due?");
  expect(voice.said[1]).toContain("When is PS4 due?");

  c.send({ type: "call.end", botId: "school", callId });
  await phone.closed;
  await c.until((s) => callOf(s, "school").status === "ended");
  expect(phone.events.at(-1)).toEqual({ type: "ended", status: "ended" });
  expect(lines(c.state()).slice(0, 2)).toEqual([
    ["bot", "Hey, it's school."],
    ["you", "When is PS4 due?"],
  ]);
  expect(voice.lines).toBe(0);
  await settle(100);
  expect(harnesses.claude.heard).toHaveLength(1);
});

async function asksFor(voice: FakeVoice, phone: Phone, text: string) {
  await says(voice, phone, text);
  voice.emit({ type: "handoff", request: text });
}

function keepSending(frame: (n: number) => void) {
  let n = 0;
  const timer = setInterval(() => frame(n++), 60);
  return () => clearInterval(timer);
}

test("a result is said over steady noise in the room", async () => {
  const { port, voice } = boot();
  const c = await withBot(port);
  const { phone } = await calling(port, voice);
  const stop = keepSending(() => phone.noise(900));
  await asksFor(voice, phone, "When is PS4 due?");
  await c.until(replied);
  await until(() => voice.said.some((line) => line.includes("When is PS4 due?")), "the result over the noise");
  stop();
}, 15_000);

test("a result is said within the longest wait while people keep talking near him", async () => {
  const { port, voice } = boot();
  const c = await withBot(port);
  const { phone } = await calling(port, voice);
  const stop = keepSending((n) => (n % 10 === 9 ? phone.quiet() : phone.talk()));
  await asksFor(voice, phone, "When is PS4 due?");
  await c.until(replied);
  const readyAt = Date.now();
  while (!voice.said.some((line) => line.includes("When is PS4 due?"))) {
    expect(Date.now() - readyAt).toBeLessThan(LONGEST_WAIT_MS + 500);
    await settle(20);
  }
  stop();
}, 20_000);

test("a result cut off by other people talking is said again, and one he talks back to isn't", async () => {
  const { port, voice } = boot();
  const c = await withBot(port);
  const { phone } = await calling(port, voice);
  voice.soundMs = 4_000;
  await asksFor(voice, phone, "When is PS4 due?");
  await c.until(replied);
  const tellings = () => voice.said.filter((line) => line.includes("When is PS4 due?")).length;
  await until(() => tellings() === 1 && phone.state() === "speaking", "the result");
  phone.talk();
  voice.emit({ type: "flush" });
  voice.hears("Pass me the salt, Ravi.");
  await until(() => tellings() === 2 && phone.state() === "speaking", "the result again");
  phone.talk();
  voice.emit({ type: "flush" });
  voice.hears("Wait, which class?");
  voice.speaks("Physics.");
  await settle(3_500);
  expect(tellings()).toBe(2);
}, 20_000);

test("a voice that stays silent instead of saying the result is asked again", async () => {
  const { port, voice } = boot();
  const c = await withBot(port);
  const { phone } = await calling(port, voice);
  let silent = true;
  voice.onSay = (text) => {
    if (!silent) return text;
    silent = false;
    return null;
  };
  await asksFor(voice, phone, "When is PS4 due?");
  await c.until(replied);
  await until(() => lines(c.state()).some(([role, text]) => role === "bot" && text!.includes("When is PS4 due?")));
  expect(voice.said.filter((line) => line.includes("When is PS4 due?"))).toHaveLength(2);
}, 15_000);

test("small talk stays on the call, and the manager reads it before its next turn", async () => {
  const { port, voice, harnesses } = boot();
  const c = await withBot(port);
  c.send({ type: "chat.send", botId: "school", text: "Morning." });
  await c.until(replied);
  const { callId, phone } = await calling(port, voice);
  await says(voice, phone, "How's it going?");
  voice.speaks("Good. Quiet morning.");
  c.send({ type: "call.end", botId: "school", callId });
  await c.until((s) => callOf(s, "school").status === "ended");
  await settle(100);
  expect(harnesses.claude.heard).toHaveLength(1);
  expect(asked(c.state())).toEqual(["Morning."]);
  c.send({ type: "chat.send", botId: "school", text: "Anything new?" });
  await c.until(() => harnesses.claude.heard.length === 2);
  expect(harnesses.claude.heard[1]).toContain("Kausthubh: How's it going?\nYou: Good. Quiet morning.");
});

test("what he says to other people never becomes a request, not with the next one and not at hangup", async () => {
  const { port, voice, harnesses } = boot();
  const c = await withBot(port);
  const { callId, phone } = await calling(port, voice);
  await says(voice, phone, "Mom, I'm on the phone.");
  voice.emit({ type: "aside" });
  await asksFor(voice, phone, "When is PS4 due?");
  await c.until(replied);
  await says(voice, phone, "Two coffees, please.");
  voice.emit({ type: "aside" });
  c.send({ type: "call.end", botId: "school", callId });
  await c.until((s) => callOf(s, "school").status === "ended");
  await settle(100);
  expect(asked(c.state())).toEqual(["When is PS4 due?"]);
  expect(harnesses.claude.heard).toHaveLength(1);
});

const patient = () => boot(undefined, undefined, undefined, 2_000);
const sent = (harness: FakeHarness) => harness.heard.filter((text) => text.includes("[Call] He said this out loud"));

test("a request starts within five seconds while people keep talking near him", async () => {
  const { port, voice, harnesses } = patient();
  await withBot(port);
  const { phone } = await calling(port, voice);
  const stop = keepSending(() => phone.talk());
  await asksFor(voice, phone, "When is PS4 due?");
  const askedAt = Date.now();
  while (!harnesses.claude.heard.length) {
    expect(Date.now() - askedAt).toBeLessThan(5_000);
    await settle(20);
  }
  stop();
}, 20_000);

test("a request he pauses inside reaches the manager once, whole, even when the voice hands off twice", async () => {
  const { port, voice, harnesses } = patient();
  const c = await withBot(port);
  const { phone } = await calling(port, voice);
  await asksFor(voice, phone, "Email Priya that I'm late.");
  voice.speaks("On it, emailing Priya.");
  await settle(1_500);
  await asksFor(voice, phone, "And ask her to save me a seat.");
  await c.until(replied);
  await settle(300);
  expect(asked(c.state())).toEqual(["Email Priya that I'm late. And ask her to save me a seat."]);
  expect(sent(harnesses.claude)).toHaveLength(1);
});

test("the second half of a request still counts when the voice only answers it or takes it for side talk", async () => {
  const { port, voice, harnesses } = patient();
  const c = await withBot(port);
  const { phone } = await calling(port, voice);
  await asksFor(voice, phone, "Remind me to call the dentist tomorrow.");
  await says(voice, phone, "Actually, make that Friday.");
  voice.speaks("Okay, Friday.");
  await says(voice, phone, "In the morning.");
  voice.emit({ type: "aside" });
  await c.until(replied);
  expect(asked(c.state())).toEqual(["Remind me to call the dentist tomorrow. Actually, make that Friday."]);
  expect(sent(harnesses.claude)).toEqual([
    expect.stringContaining('Count it only if it adds to the request or corrects it: "In the morning."'),
  ]);
});

test("a correction that comes later changes the job instead of starting a second one", async () => {
  const { port, voice, harnesses } = boot();
  const c = await withBot(port);
  const { phone } = await calling(port, voice);
  await asksFor(voice, phone, "Look up flights to Denver.");
  await c.until(replied);
  await asksFor(voice, phone, "Only the second week of January.");
  await until(() => sent(harnesses.claude).length === 2, "the correction");
  expect(sent(harnesses.claude)[0]).not.toContain("Just before this he asked");
  expect(sent(harnesses.claude)[1]).toContain(
    `Just before this he asked: "Look up flights to Denver." If this adds to that or corrects it, change that job. Don't start a second one.`,
  );
});

test("hanging up inside a request sends what he said so far, once", async () => {
  const { port, voice } = patient();
  const c = await withBot(port);
  const { callId, phone } = await calling(port, voice);
  await asksFor(voice, phone, "Email Priya that I'm late.");
  await says(voice, phone, "And ask her to save me a seat.");
  c.send({ type: "call.end", botId: "school", callId });
  await c.until((s) => callOf(s, "school").status === "ended");
  await c.until(replied);
  expect(asked(c.state())).toEqual(["Email Priya that I'm late. And ask her to save me a seat."]);
});

test("a handoff that beats the transcript waits for his whole sentence", async () => {
  const { port, voice, harnesses } = boot();
  const c = await withBot(port);
  const { phone } = await calling(port, voice);
  phone.talk();
  voice.emit({ type: "caption", role: "you", text: "Move the" });
  voice.emit({ type: "handoff", request: "Move the dentist to Friday." });
  await settle(50);
  voice.emit({ type: "said", role: "you", text: "Move the dentist to Friday, please." });
  await c.until(replied);
  expect(asked(c.state())).toEqual(["Move the dentist to Friday, please."]);
  expect(harnesses.claude.heard).toHaveLength(1);
});

test("hanging up right after a request still sends it, once", async () => {
  const { port, voice, harnesses } = boot();
  const c = await withBot(port);
  const { callId, phone } = await calling(port, voice);
  await says(voice, phone, "Email Professor Lee that I'm sick.");
  c.send({ type: "call.end", botId: "school", callId });
  await c.until(replied);
  await settle(100);
  expect(asked(c.state())).toEqual(["Email Professor Lee that I'm sick."]);
  expect(harnesses.claude.heard).toHaveLength(1);
});

test("the voice gets the bot's rules, memory, open work and past chat as background, never as something to answer", async () => {
  const { port, voice, chitti } = boot();
  const c = await withBot(port);
  c.send({ type: "chat.send", botId: "school", text: "Is the lab report in?" });
  await c.until(replied);
  c.send({
    type: "bot.update",
    botId: "school",
    patch: {
      voiceSettings: { voice: "ember" },
      job: "Keeps track of classes. Never book Mondays.",
    },
  });
  await c.until((s) => s.bots.school!.bot.voiceSettings?.voice === "ember");
  await solAsks(port, chitti, "school", extensionEmail("Send the extension email?"));
  await calling(port, voice);
  const [{ prompt, voice: sound }] = voice.briefs as [(typeof voice.briefs)[number]];
  expect(sound).toBe("ember");
  expect(prompt).toContain('You are "school", one of Kausthubh\'s bots in Chitti.');
  expect(prompt).toContain('Your job, in his words: "Keeps track of classes. Never book Mondays."');
  expect(prompt).toContain("Waiting for him: Send the extension email?");
  expect(prompt).toMatch(/All of it is already dealt with[^\n]*\nHim: Is the lab report in\?\nYou: /);
  expect(voice.said).toEqual(["Hey, it's school."]);
});

const limit = () => ({ why: "is at its limit", until: Date.now() + 3_600_000 });

for (const [name, down] of [
  ["missing", (v: FakeVoice) => (v.out = { why: "isn't signed in" })],
  ["at its limit", (v: FakeVoice) => (v.out = limit())],
  ["failing at the start", (v: FakeVoice) => (v.failing = { why: "didn't answer in time" })],
] as const)
  for (const [index, label] of ["Codex", "Claude", "ElevenLabs"].entries())
    test(`with ${label} ${name}, the call uses the next voice and says why it was skipped`, async () => {
      const all = ["Codex", "Claude", "ElevenLabs"].map((l) => new FakeVoice(l.toLowerCase(), l));
      down(all[index]!);
      const order = [all[index]!, ...all.filter((v) => v !== all[index])];
      const { port } = boot(order);
      await withBot(port);
      const next = order[1]!;
      const { phone } = await calling(port, next);
      expect(order[0]!.said).toEqual([]);
      expect(order[0]!.briefs).toHaveLength(name === "failing at the start" ? 1 : 0);
      expect(order[2]!.briefs).toHaveLength(0);
      const { why, until: back } = (order[0]!.out ?? order[0]!.failing)!;
      expect(phone.running()).toEqual({
        voice: next.label,
        skipped: [{ voice: label, why, ...(back ? { until: back } : {}) }],
        model: "Opus",
        firstSoundMs: null,
      });
    });

test("time to first sound counts from when he stops talking, and the greeting doesn't count", async () => {
  const voice = new FakeVoice();
  const { port } = boot([voice]);
  await withBot(port);
  const { phone } = await calling(port, voice);
  expect(phone.running()?.firstSoundMs).toBeNull();
  phone.talk();
  phone.quiet();
  await Bun.sleep(800);
  phone.quiet();
  await Bun.sleep(100);
  voice.speaks("It's at three.");
  await until(() => phone.running()?.firstSoundMs !== null);
  expect(phone.running()?.firstSoundMs).toBeWithin(850, 1_400);
});

test("a limit found while calling is remembered until it resets, so the next call doesn't try it", async () => {
  const codex = new FakeVoice();
  const spare = new FakeVoice("elevenlabs", "ElevenLabs");
  codex.failing = { why: "is at its limit", until: Date.now() + 1_000 };
  const { port } = boot([codex, spare]);
  const c = await withBot(port);
  for (let call = 1; call <= 2; call++) {
    const { body } = await post(port, "/api/calls", { botId: "school" });
    c.send({ type: "call.end", botId: "school", callId: body.callId });
    await c.until((s) => callOf(s, "school")?.status === "ended" && callOf(s, "school").id === body.callId);
    expect([codex.briefs.length, spare.briefs.length]).toEqual([1, call]);
  }
  codex.failing = null;
  await settle(1_000);
  await calling(port, codex);
  expect(codex.briefs).toHaveLength(2);
});

test("with no voice left, a call says so, Settings says why, no call is left behind, and the bot is told to text", async () => {
  const codex = new FakeVoice();
  const back = Date.now() + 5 * 86_400_000;
  codex.out = { why: "is at its limit", until: back };
  const eleven = new FakeVoice("elevenlabs", "ElevenLabs");
  eleven.out = { why: "has no key" };
  const { port, chitti } = boot([codex, eleven]);
  const c = await withBot(port);
  const error = "No voice is available right now.";
  expect(await post(port, "/api/calls", { botId: "school" })).toEqual({
    status: 409,
    body: { ok: false, error, noVoice: true },
  });
  expect(await fetch(`http://127.0.0.1:${port}/api/calls/key`).then((r) => r.json())).toEqual({
    saved: false,
    voices: [
      { voice: "Codex", cost: null, why: "is at its limit", until: back },
      { voice: "ElevenLabs", cost: null, why: "has no key" },
    ],
  });
  expect(chitti.log.state().bots.school!.items).toEqual([]);
  c.send({ type: "chat.send", botId: "school", text: "call me: Got a minute?" });
  await c.until(replied);
  expect(chitti.log.state().bots.school!.call).toBeFalsy();
  expect(JSON.stringify(c.state().bots.school!.items)).toContain(`${error} Text him instead.`);
});

test("a voice that dies while he waits: the call goes on, his words reach the manager once and he hears one short line", async () => {
  const codex = new FakeVoice();
  const eleven = new FakeVoice("elevenlabs", "ElevenLabs");
  const { port, harnesses } = boot([codex, eleven]);
  const c = await withBot(port);
  const { callId, phone } = await calling(port, codex);
  await says(codex, phone, "Reschedule my dentist.");
  codex.dies("is at its limit", Date.now() + 3_600_000);
  await until(() => eleven.said.length >= 1, "the next voice");
  expect(eleven.said[0]).toBe("Sorry, I dropped for a second. I got that, I'm on it.");
  await c.until(replied);
  await until(() => eleven.said.length === 2, "the result on the new voice");
  eleven.emit({ type: "handoff", request: "Reschedule his dentist appointment." });
  await settle(100);
  expect(asked(c.state())).toEqual(["Reschedule my dentist."]);
  expect(harnesses.claude.heard).toHaveLength(1);
  expect(callOf(c.state(), "school")).toMatchObject({ id: callId, status: "live" });
  expect(phone.events.filter((e) => e.type === "switched")).toEqual([
    { type: "switched", text: "The line dropped. You're still on." },
  ]);
  expect(phone.running()).toMatchObject({ voice: "ElevenLabs", skipped: [{ voice: "Codex", why: "is at its limit" }] });
  expect(eleven.briefs[0]!.prompt).toContain("Him: Reschedule my dentist.");
  expect(eleven.briefs[0]!.prompt).toMatch(/Already handed off on this call[^\n]*\nReschedule my dentist\./);
});

test("a voice that dies after handing off doesn't send the request again", async () => {
  const codex = new FakeVoice();
  const eleven = new FakeVoice("elevenlabs", "ElevenLabs");
  const { port, harnesses } = boot([codex, eleven]);
  const c = await withBot(port);
  const { phone } = await calling(port, codex);
  await says(codex, phone, "Reschedule my dentist.");
  codex.emit({ type: "handoff", request: "Reschedule the dentist." });
  codex.dies();
  await until(() => eleven.said.length >= 1, "the next voice");
  await c.until(replied);
  await settle(100);
  expect(harnesses.claude.heard).toHaveLength(1);
  expect(asked(c.state())).toEqual(["Reschedule my dentist."]);
  expect(eleven.said[0]).toBe("Sorry, I dropped for a second. I'm back.");
});

test("a voice that dies before it says the result leaves it to the next voice", async () => {
  const codex = new FakeVoice();
  const eleven = new FakeVoice("elevenlabs", "ElevenLabs");
  const { port } = boot([codex, eleven]);
  await withBot(port);
  const { phone } = await calling(port, codex);
  codex.onSay = () => null;
  await says(codex, phone, "When is PS4 due?");
  codex.emit({ type: "handoff", request: "When is PS4 due?" });
  await until(() => codex.said.length === 2, "the result handed to the first voice");
  codex.dies();
  await until(() => eleven.said.length === 2, "the result on the next voice");
  expect(eleven.said).toEqual(["Sorry, I dropped for a second. I'm back.", codex.said[1]!]);
  await settle(200);
  expect(eleven.said).toHaveLength(2);
});

test("what he says while the voices change is heard by the new one", async () => {
  const codex = new FakeVoice();
  const eleven = new FakeVoice("elevenlabs", "ElevenLabs");
  const gate = Promise.withResolvers<void>();
  const open = eleven.open.bind(eleven);
  eleven.open = async (...args) => {
    await gate.promise;
    return open(...args);
  };
  const { port } = boot([codex, eleven]);
  await withBot(port);
  const { phone } = await calling(port, codex);
  codex.dies();
  phone.talk(300);
  await settle();
  expect(eleven.heard).toBe(0);
  gate.resolve();
  await until(() => eleven.heard >= 7_200, "the held audio");
});

test("when the only voice dies it is tried again, and when it can't come back the call ends saying why", async () => {
  const codex = new FakeVoice();
  const { port } = boot([codex]);
  const c = await withBot(port);
  const { phone } = await calling(port, codex);
  codex.dies();
  await until(() => codex.said.includes("Sorry, I dropped for a second. I'm back."), "the same voice again");
  codex.failing = { why: "isn't signed in" };
  codex.dies();
  await phone.closed;
  const error = "No voice is available right now.";
  expect(phone.events.at(-1)).toEqual({ type: "ended", status: "failed", error, noVoice: true });
  await c.until((s) => callOf(s, "school").status === "failed");
});

test("on hold for a real phone call the voice hangs up, his request still goes through, and the result is said when he's back", async () => {
  const { port, voice, harnesses } = boot();
  const c = await withBot(port);
  const { callId, phone } = await calling(port, voice);
  await says(voice, phone, "When is PS4 due?");
  phone.signal({ type: "hold", on: true });
  await until(() => voice.lines === 0, "the voice to hang up");
  await c.until(replied);
  await settle(200);
  expect(voice.said).toEqual(["Hey, it's school."]);
  expect(callOf(c.state(), "school")).toMatchObject({ id: callId, status: "live" });
  phone.signal({ type: "hold", on: false });
  await until(() => voice.said.length === 3, "the result");
  expect(voice.said[1]).toBe("I'm back.");
  expect(voice.said[2]).toContain("When is PS4 due?");
  expect(voice.briefs).toHaveLength(2);
  expect(asked(c.state())).toEqual(["When is PS4 due?"]);
  expect(harnesses.claude.heard).toHaveLength(1);
});

test("a hold while the voice is still being replaced leaves one voice, open only after he's back", async () => {
  const codex = new FakeVoice();
  const eleven = new FakeVoice("elevenlabs", "ElevenLabs");
  const gate = Promise.withResolvers<void>();
  const open = eleven.open.bind(eleven);
  eleven.open = async (...args) => {
    await gate.promise;
    return open(...args);
  };
  const { port } = boot([codex, eleven]);
  const c = await withBot(port);
  const { phone } = await calling(port, codex);
  codex.failing = { why: "stopped answering" };
  codex.dies();
  await settle(100);
  phone.signal({ type: "hold", on: true });
  await settle(100);
  gate.resolve();
  await settle(200);
  expect(eleven.lines + codex.lines).toBe(0);
  expect(callOf(c.state(), "school").status).toBe("live");
  codex.failing = null;
  phone.signal({ type: "hold", on: false });
  await until(() => eleven.lines + codex.lines === 1, "one voice back");
});

test("picking another voice in the call moves it to that voice and says so", async () => {
  const { port, voice } = boot();
  const c = await withBot(port);
  const { callId } = await calling(port, voice);
  c.send({
    type: "bot.update",
    botId: "school",
    patch: { voiceSettings: { voice: "cove", speed: "faster", language: "es" } },
  });
  await until(() => voice.said.length === 2, "the new voice");
  expect(voice.said[1]).toBe("How's this?");
  expect(voice.briefs[1]).toMatchObject({ callId, voice: "cove", speed: "faster", language: "es" });
  expect(voice.lines).toBe(1);
});

test("the card left in chat has one short line for each thing the bot finished on the call", async () => {
  const { port, voice, harnesses } = boot();
  const c = await withBot(port);
  const { callId, phone } = await calling(port, voice);
  for (const text of ["When is PS4 due?", "Move the dentist to Friday."]) {
    const done = harnesses.claude.heard.length + 1;
    await says(voice, phone, text);
    voice.emit({ type: "handoff", request: text });
    await c.until((s) => harnesses.claude.heard.length === done && !s.bots.school!.turn);
    await until(() => voice.said.length === done + 1 && phone.state() === "listening", "the result");
  }
  c.send({ type: "call.end", botId: "school", callId });
  await c.until((s) => callOf(s, "school").status === "ended" && callOf(s, "school").done.length === 2);
  expect(callOf(c.state(), "school").done).toEqual([
    "Got it: Live conversation for reference only.",
    "Got it: Live conversation for reference only.",
  ]);
});

const extensionEmail = (title: string) => ({
  action: "send",
  title,
  details: [{ label: "To", value: "Professor Lee" }],
  site: "https://mail.example.test",
});
const QUESTION = "Review the outgoing message in chat. Should I go ahead? Say yes or no.";
const cards = (s: AppState) => s.bots.school!.items.filter((i) => i.kind === "card");

async function finishes(phone: Phone, text: string, time = 1) {
  await until(() => {
    const heard = phone.events.flatMap((e, i) =>
      e.type === "caption" && e.role === "bot" && e.text === text ? [i] : [],
    );
    const from = heard[time - 1];
    const spoke = phone.events.slice(from).some((e) => e.type === "state" && e.state === "speaking");
    return from !== undefined && spoke && phone.state() === "listening";
  }, `"${text}" to finish playing`);
}

test("a spoken yes settles one small send approval, and the manager hears the approval once", async () => {
  const { port, voice, harnesses, chitti } = boot();
  const c = await withBot(port);
  const { phone } = await calling(port, voice);
  await solAsks(port, chitti, "school", extensionEmail("Send the extension email to Professor Lee?"));
  await finishes(phone, QUESTION);
  expect(voice.said.join(" ")).not.toMatch(/Professor Lee|extension email/);
  await says(voice, phone, "Yeah, go ahead.");
  voice.emit({ type: "handoff", request: "He approved sending the email." });
  await c.until((s) => cards(s).some((i) => i.answer?.type === "approve"));
  expect("always" in cards(c.state())[0]!.answer!).toBe(false);
  await c.until((s) => !s.bots.school!.turn && harnesses.claude.heard.length === 1);
  expect(harnesses.claude.heard[0]).toContain('Kausthubh allowed "Send the extension email to Professor Lee?" once.');
  expect(asked(c.state())).toEqual([]);
  await settle(800);
  await says(voice, phone, "Yes.");
  voice.emit({ type: "handoff", request: "Yes." });
  await c.until(() => harnesses.claude.heard.length === 2);
  expect(harnesses.claude.heard[1]).toEndWith("\n\nYes.");
});

test("a question cut off by a change of voice is asked again, and only a yes to that one counts", async () => {
  const codex = new FakeVoice();
  const eleven = new FakeVoice("elevenlabs", "ElevenLabs");
  const { port, chitti } = boot([codex, eleven]);
  const c = await withBot(port);
  const { phone } = await calling(port, codex);
  await solAsks(port, chitti, "school", extensionEmail("Send the extension email?"));
  await finishes(phone, QUESTION);
  codex.dies();
  await until(() => eleven.lines === 1, "the next voice");
  await says(eleven, phone, "Yes.");
  await settle(100);
  expect(cards(c.state())).toMatchObject([{ answer: null }]);
  await finishes(phone, QUESTION, 2);
  await settle(800);
  await says(eleven, phone, "Yes.");
  await c.until((s) => cards(s).some((i) => i.answer?.type === "approve"));
});

test("NoStaleYes: a second approval during the first one's question leaves both cards open", async () => {
  const { port, voice, chitti } = boot();
  const c = await withBot(port);
  const { phone } = await calling(port, voice);
  voice.soundMs = 600;
  await solAsks(port, chitti, "school", extensionEmail("Send the first email?"));
  await until(() => voice.said.includes(QUESTION), "the question");
  await solAsks(port, chitti, "school", extensionEmail("Send the second email?"));
  await until(() => voice.said.length === 3 && phone.state() === "listening", "the second card");
  await says(voice, phone, "Yes.");
  await settle();
  expect(voice.said.at(-1)).toBe("Review the outgoing message in chat. It's on your screen.");
  expect(cards(c.state())).toMatchObject([{ answer: null }, { answer: null }]);
});

test("NoStaleYes: a correction typed during the question leaves the card open", async () => {
  const { port, voice, chitti } = boot();
  const c = await withBot(port);
  const { phone } = await calling(port, voice);
  voice.soundMs = 600;
  await solAsks(port, chitti, "school", extensionEmail("Send the extension email?"));
  await until(() => voice.said.includes(QUESTION), "the question");
  c.send({ type: "chat.send", botId: "school", text: "Wait, change the date first." });
  await c.until((s) => s.bots.school!.items.some((i) => i.kind === "user"));
  await until(() => phone.state() === "listening", "the question to finish");
  await says(voice, phone, "Yes.");
  await settle();
  expect(cards(c.state())).toMatchObject([{ answer: null }]);
});

for (const [name, spoil] of [
  [
    "said before his phone played the question",
    async (voice: FakeVoice) => until(() => voice.said.includes(QUESTION), "the question"),
  ],
  [
    "to a question his phone never played",
    async (_: FakeVoice, phone: Phone) => {
      await finishes(phone, QUESTION);
      await settle(200);
    },
  ],
] as const)
  test(`NoStaleYes: a yes ${name} leaves the card open`, async () => {
    const { port, voice, chitti } = boot();
    const c = await withBot(port);
    const { body } = await post(port, "/api/calls", { botId: "school" });
    const phone = await phoneOn(port, body.callId, name.startsWith("said"));
    await until(() => phone.state() === "listening", "the greeting");
    voice.soundMs = 500;
    await solAsks(port, chitti, "school", extensionEmail("Send the extension email?"));
    await spoil(voice, phone);
    await says(voice, phone, "Yes.");
    await settle(600);
    expect(cards(c.state())).toMatchObject([{ answer: null }]);
  });

test("NoStaleYes: a voice that never asked the question can't have it answered", async () => {
  const { port, voice, chitti } = boot();
  const c = await withBot(port);
  const { phone } = await calling(port, voice);
  voice.onSay = () => "There's a message to look at.";
  await solAsks(port, chitti, "school", extensionEmail("Send the extension email?"));
  await finishes(phone, "There's a message to look at.");
  await says(voice, phone, "Yes.");
  await settle();
  expect(cards(c.state())).toMatchObject([{ answer: null }]);
});

test("payments still need his fingerprint: a spoken yes goes to the manager, not the card", async () => {
  const { port, voice, chitti, harnesses } = boot();
  const c = await withBot(port);
  const { phone } = await calling(port, voice);
  await solAsks(port, chitti, "school", {
    action: "pay",
    title: "Pay $12.20 to Cloudflare?",
    payment: { amount: "$12.20", card: "Visa ending 4242" },
    site: "https://dash.cloudflare.com",
  });
  await until(() => voice.said.at(-1)?.endsWith("Approve it with your fingerprint on your phone."), "the cue");
  await until(() => phone.state() === "listening", "the cue to finish");
  await says(voice, phone, "yes");
  voice.emit({ type: "handoff", request: "He says yes to the payment." });
  await c.until(() => harnesses.claude.heard.length === 1);
  expect(cards(c.state())).toMatchObject([{ answer: null }]);
});

test("a code said out loud never reaches the manager or the chat", async () => {
  const { port, voice, chitti, harnesses } = boot();
  await withBot(port);
  const { phone } = await calling(port, voice);
  const digits = "eight two three nine one five";
  await says(voice, phone, `my OTP is ${digits}`);
  voice.emit({ type: "handoff", request: `Use the code ${digits}` });
  await until(
    () => voice.said.at(-1) === "Please don't say passwords or codes out loud. Use the private form in chat.",
    "the warning",
  );
  await settle();
  expect(harnesses.claude.heard).toEqual([]);
  expect(JSON.stringify(chitti.log.since(0))).not.toContain(digits);
  expect(JSON.stringify(phone.events)).not.toContain(digits);
});

test("only what comes from the call or the chat is read aloud, and a private reply is only mentioned", async () => {
  const { port, voice, chitti } = boot();
  const c = await withBot(port);
  await calling(port, voice);
  const turn = (id: string, origin: unknown, text: string, privateToChat?: true) => {
    chitti.log.append({ type: "turn.started", botId: "school", turnId: id, harness: "claude", origin } as never);
    chitti.log.append({
      type: "item.added",
      item: { kind: "bot", id: `${id}-said`, botId: "school", at: Date.now(), text, harness: "claude", privateToChat },
    } as never);
    chitti.log.append({ type: "turn.ended", botId: "school", turnId: id, status: "completed" } as never);
  };
  turn("mail", { type: "signal", kind: "gmail", signalId: "1" }, "Professor Lee moved the exam.");
  turn("morning", { type: "routine", routineId: "r" }, "Here's your morning plan.");
  turn("other", { type: "handoff", fromBotId: "inbox" }, "The inbox bot asked about rent.");
  turn("chat", { type: "chat" }, "The password reset page is at https://example.test/reset, all done.");
  turn("quiet", { type: "chat" }, "Your balance is $12.", true);
  await until(() => voice.said.length === 3, "both chat replies");
  await settle(100);
  expect(voice.said.slice(1)).toEqual([
    "The password reset page is at the link in chat, all done.",
    "I put that in chat.",
  ]);
  expect(c.state().bots.school!.items.filter((i) => i.kind === "bot")).toHaveLength(5);
});

test("Interrupt silences the rest of what it's saying, and the next thing it says is heard", async () => {
  const { port, voice } = boot();
  await withBot(port);
  const { phone } = await calling(port, voice);
  voice.soundMs = 5_000;
  voice.speaks("A very long story.");
  await until(() => phone.state() === "speaking", "the story");
  phone.signal({ type: "cut" });
  await until(() => phone.events.some((e) => e.type === "flush"), "the flush");
  const { audio } = phone;
  expect(audio).toBeLessThan(24_000);
  voice.emit({ type: "audio", pcm: new Int16Array(4_800).fill(9_000) });
  await settle(100);
  expect(phone.audio).toBe(audio);
  phone.talk();
  await until(() => phone.state() === "hearing", "him talking");
  voice.soundMs = 60;
  voice.speaks("Okay.");
  await until(() => phone.audio > audio, "the next words");
});

test("a phone that loses its connection can come back to the same call, and one that stays away ends it", async () => {
  const { port, voice } = boot();
  const c = await withBot(port);
  const { callId, phone } = await calling(port, voice);
  phone.leave();
  await phone.closed;
  await settle(500);
  const back = await phoneOn(port, callId);
  await until(() => back.running(), "the running details");
  await settle(1_200);
  expect(callOf(c.state(), "school").status).toBe("live");
  back.leave();
  await c.until((s) => callOf(s, "school").status === "ended");
  expect(voice.lines).toBe(0);
  const late = await phoneOn(port, callId);
  await late.closed;
  expect(late.events).toEqual([{ type: "ended", status: "ended" }]);
});

test("a bot calls him: it rings with its reason, and the reason is its first line", async () => {
  const { port, voice } = boot();
  const c = await withBot(port);
  c.send({ type: "chat.send", botId: "school", text: "call me: PS4 is due at 11:59 and still needs your OK." });
  await c.until((s) => callOf(s, "school")?.status === "ringing" && !s.bots.school!.turn);
  expect(summarize(c.state().bots.school!)).toMatchObject({
    status: "need",
    line: "Calling you: PS4 is due at 11:59 and still needs your OK.",
  });
  const callId = callOf(c.state(), "school").id;
  expect(voice.briefs).toEqual([]);
  expect(await post(port, `/api/calls/${callId}/answer`, {})).toEqual({ status: 200, body: { ok: true, callId } });
  await c.until((s) => callOf(s, "school").status === "live");
  await settle();
  expect(voice.said).toEqual([]);
  await phoneOn(port, callId);
  await until(() => voice.said.length === 1, "the first line");
  await settle();
  expect(voice.said).toEqual(["PS4 is due at 11:59 and still needs your OK."]);
  expect(await post(port, `/api/calls/${callId}/answer`, {})).toEqual({
    status: 409,
    body: { ok: false, error: "That call isn't ringing anymore." },
  });
});

test("a missed call turns into a text from the manager", async () => {
  const { port, harnesses } = boot(undefined, 60);
  const steer = spyOn(harnesses.claude, "steer");
  const followUp =
    "[Call] He didn't pick up your call about: The site is down. I can roll back.. Text him what you needed instead, the way a coworker follows up after a missed call: one or two short messages.";
  const c = await withBot(port);
  c.send({ type: "chat.send", botId: "school", text: "call me: The site is down. I can roll back." });
  await c.until((s) => callOf(s, "school")?.status === "missed");
  await c.until((s) => s.bots.school!.items.some((i) => i.kind === "bot" && i.text.endsWith(followUp)));
  const steerIndex = steer.mock.calls.findIndex(([, text]) => text === followUp);
  const wasSteered = (await steer.mock.results[steerIndex]?.value) === true;
  expect(harnesses.claude.heard.includes(followUp) || wasSteered).toBe(true);
});

test("declining a ringing call tells the manager to text instead", async () => {
  const { port, harnesses } = boot();
  const c = await withBot(port);
  c.send({ type: "chat.send", botId: "school", text: "call me: Dentist has Thursday at 3 held. Take it?" });
  await c.until((s) => callOf(s, "school")?.status === "ringing" && !s.bots.school!.turn);
  c.send({ type: "call.decline", botId: "school", callId: callOf(c.state(), "school").id });
  await c.until((s) => callOf(s, "school").status === "declined");
  await c.until(() => harnesses.claude.heard.some((h) => h.startsWith("[Call] He declined")));
});

test("the assistant stays quiet until he speaks, sends screen hints once, and a silent session leaves no chat item", async () => {
  const { port, voice, harnesses } = boot();
  const c = await withBot(port);
  const quiet = await calling(port, voice, { context: null });
  await c.until((s) => s.bots.school!.call?.status === "live");
  expect(summarize(c.state().bots.school!).line).toBe("Talking with you");
  c.send({ type: "call.end", botId: "school", callId: quiet.callId });
  await c.until((s) => !s.bots.school!.call);
  expect(c.state().bots.school!.items.filter((i) => i.kind === "call")).toEqual([]);
  expect(voice.said).toEqual([]);

  const context = {
    package: "com.android.chrome",
    title: "Problem Set 5",
    text: "Deadline: December 12\nVerification code: 623714",
  };
  const { callId, phone } = await calling(port, voice, { context });
  expect(voice.briefs[1]!.prompt).toContain("Problem Set 5");
  for (const [text, request] of [
    ["What's due on this?", "Find what's due."],
    ["And after that?", "Find what's due next."],
  ] as const) {
    const turns = harnesses.claude.heard.length;
    const { length } = voice.said;
    await says(voice, phone, text);
    voice.emit({ type: "handoff", request });
    await until(() => voice.said.length > length && phone.state() === "listening", "the answer");
    expect(harnesses.claude.heard).toHaveLength(turns + 1);
  }
  const chat = c.state().bots.school!.items;
  expect(asked(c.state())).toEqual(["What's due on this?", "And after that?"]);
  expect(chat.filter((i) => i.kind === "bot")).toHaveLength(2);
  expect(harnesses.claude.heard[0]).toContain("[Voice] He said this out loud to his phone's assistant.");
  expect(harnesses.claude.heard[0]).toContain("Problem Set 5");
  expect(JSON.stringify([harnesses.claude.heard, voice.briefs])).not.toContain("623714");
  expect(harnesses.claude.heard[1]).not.toContain("Problem Set 5");
  c.send({ type: "call.end", botId: "school", callId });
  await c.until((s) => !s.bots.school!.call);
  expect(callOf(c.state(), "school")).toMatchObject({ assistant: true, status: "ended" });
});

test("a restart ends interrupted calls once and replays to the same state", async () => {
  const { port, home, chitti, voice } = boot();
  const c = await withBot(port);
  c.send({ type: "bot.create", id: "inbox", job: "Mail", apps: [] });
  await c.until((s) => !!s.bots.inbox);
  const live = await calling(port, voice);
  await says(voice, live.phone, "Check the fall schedule.");
  voice.emit({ type: "handoff", request: "Check the fall schedule." });
  await c.until(replied);
  await until(() => voice.said.length === 2 && live.phone.state() === "listening", "the result");
  c.send({ type: "chat.send", botId: "inbox", text: "call me: Other conversation." });
  await c.until((s) => s.bots.inbox?.call?.status === "ringing" && !s.bots.inbox.turn);
  const before = callOf(chitti.log.state(), "school").lines;
  const recovered = mkdtempSync(join(tmpdir(), "chitti-recovered-"));
  const db = new Database(join(home, "events.sqlite"));
  try {
    db.run("VACUUM INTO ?", [join(recovered, "events.sqlite")]);
  } finally {
    db.close();
  }
  const next = boot(undefined, 5000, recovered);
  const state = await fetch(`http://127.0.0.1:${next.port}/api/state`).then((r) => r.json() as Promise<AppState>);
  expect(state.bots.school!.call).toBeNull();
  expect(callOf(state, "inbox").status).toBe("missed");
  expect(callOf(state, "school")).toMatchObject({ id: live.callId, status: "ended", lines: before });
  const events = next.chitti.log.since(0);
  expect(events.filter((e) => e.type === "call.ended")).toHaveLength(2);
  const replay = events.map((e) => ChittiEvent.parse(e)).reduce(applyEvent, emptyState());
  expect(replay.bots.school).toEqual(state.bots.school!);
  const late = await phoneOn(next.port, live.callId);
  await late.closed;
  expect(next.voice.briefs).toEqual([]);
});
