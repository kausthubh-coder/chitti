import { expect } from "bun:test";
import { serialTest, concurrentTest as test } from "../testFixtures.ts";
import { asked, boot, calling, callOf, post, replied, says, settle, until, withBot } from "./callAppFixture.ts";
import { FakeVoice } from "./fakeVoice.ts";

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
        answeredMs: expect.any(Number),
      });
    });

serialTest("time to first sound counts from when he stops talking, and the greeting doesn't count", async () => {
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

serialTest("a limit found while calling is remembered until it resets, so the next call doesn't try it", async () => {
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
