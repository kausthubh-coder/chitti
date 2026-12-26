import { expect } from "bun:test";
import { serialTest, concurrentTest as test } from "../testFixtures.ts";
import { threadToken } from "../tools/gateway.ts";
import {
  asked,
  boot,
  calling,
  callOf,
  client,
  post,
  replied,
  says,
  settle,
  solAsks,
  until,
  withBot,
} from "./callAppFixture.ts";
import { phoneOn } from "./callFixture.ts";
import { speakable } from "./calls.logic.ts";
import { FakeVoice } from "./fakeVoice.ts";

const health = async (port: number) =>
  ((await fetch(`http://127.0.0.1:${port}/api/health`).then((r) => r.json())) as { busy: string[] }).busy;

const eventsOf = ({ chitti }: { chitti: ReturnType<typeof boot>["chitti"] }) =>
  chitti.log.since(0).filter((e) => e.type.startsWith("call."));

test("a deploy waits for a live call: health lists its bot as busy until he hangs up", async () => {
  const { port, voice } = boot();
  const c = await withBot(port);
  const { callId, phone } = await calling(port, voice);
  expect(await health(port)).toEqual(["school"]);
  c.send({ type: "call.end", botId: "school", callId });
  await phone.closed;
  expect(await health(port)).toEqual([]);
});

test("a request he makes right before a restart still reaches the manager once, and its result is said on the same call", async () => {
  const first = boot(undefined, undefined, undefined, 2_000);
  await withBot(first.port);
  const { callId, phone } = await calling(first.port, first.voice);
  await says(first.voice, phone, "When is PS4 due?");
  first.voice.emit({ type: "handoff", request: "Find when PS4 is due." });
  first.voice.speaks("On it, checking PS4.");
  await settle(100);
  const next = await first.restart();
  expect(first.harnesses.claude.heard).toEqual([]);
  expect(phone.events.some((e) => e.type === "ended")).toBe(false);
  await phoneOn(next.port, callId);
  await until(() => next.voice.said.length === 2, "his line back and the result");
  expect(next.voice.said[0]).toBe("Sorry, I dropped for a second. I'm back.");
  expect(asked(next.chitti.log.state())).toEqual(["When is PS4 due?"]);
  expect(callOf(next.chitti.log.state(), "school").status).toBe("live");
}, 15_000);

test("a result that was ready but not said when Chitti restarted is said after it, and one he heard isn't", async () => {
  const first = boot();
  const c = await withBot(first.port);
  const { callId, phone } = await calling(first.port, first.voice);
  await says(first.voice, phone, "When is PS4 due?");
  first.voice.emit({ type: "handoff", request: "Find when PS4 is due." });
  await until(() => first.voice.said.length === 2, "the first result");
  await until(() => phone.state() === "listening", "the first result to be over");
  await says(first.voice, phone, "And when is lunch?");
  first.voice.emit({ type: "handoff", request: "Find when lunch is." });
  const talking = setInterval(() => phone.talk(), 60);
  await c.until((s) => s.bots.school!.items.filter((i) => i.kind === "bot").length === 2 && replied(s));
  clearInterval(talking);
  expect(first.voice.said).toHaveLength(2);
  const next = await first.restart();
  await phoneOn(next.port, callId);
  await until(() => next.voice.said.length === 2, "the second result");
  const results = next.chitti.log.state().bots.school!.items.flatMap((i) => (i.kind === "bot" ? [i.text] : []));
  expect(next.voice.said[1]).toBe(speakable(results[1]!));
  await settle(700);
  expect(next.voice.said).toHaveLength(2);
}, 15_000);

test("when nobody comes back after a restart, the call ends once and he gets one plain message", async () => {
  const first = boot(undefined, undefined, undefined, undefined, { callResumeMs: 300 });
  await withBot(first.port);
  await calling(first.port, first.voice);
  const next = await first.restart();
  const c = await client(next.port);
  await c.until((s) => !!s.bots.school && callOf(s, "school").status === "ended");
  const texts = c.state().bots.school!.items.flatMap((i) => (i.kind === "bot" ? [i.text] : []));
  expect(texts).toEqual(["Our call dropped when I restarted. Call me back if you still need me."]);
  expect(eventsOf(next).filter((e) => e.type === "call.ended")).toMatchObject([{ status: "ended", by: "restart" }]);
  expect(next.voice.briefs).toEqual([]);
});

test("a call that was ringing at a restart is missed, and the bot is told to text him", async () => {
  const first = boot();
  const c = await withBot(first.port);
  c.send({ type: "chat.send", botId: "school", text: "call me: PS4 is due tonight." });
  await c.until((s) => s.bots.school!.call?.status === "ringing" && !s.bots.school!.turn);
  const next = await first.restart();
  expect(callOf(next.chitti.log.state(), "school").status).toBe("missed");
  await until(() =>
    next.harnesses.claude.heard.concat(first.harnesses.claude.heard).some((text) => text.includes("He didn't pick up")),
  );
});

test("what someone near him said as he hung up starts nothing, and a request does", async () => {
  const { port, voice, harnesses } = boot();
  const c = await withBot(port);
  harnesses.claude.quickAnswer = harnesses.codex.quickAnswer = (text) =>
    JSON.stringify({ forAssistant: JSON.parse(text).words.includes("Lee") ? "yes" : "no" });
  for (const words of ["Pass me the salt, Ravi.", "Email Professor Lee that I'm sick."]) {
    const { callId, phone } = await calling(port, voice);
    await says(voice, phone, words);
    voice.said.length = 0;
    c.send({ type: "call.end", botId: "school", callId });
    await phone.closed;
    await settle(150);
  }
  await c.until(replied);
  expect(asked(c.state())).toEqual(["Email Professor Lee that I'm sick."]);
  expect(harnesses.claude.heard).toHaveLength(1);
  expect(harnesses.claude.heard[0]).toContain("He hung up right after these words");
});

for (const [what, how] of [
  ["Chitti shuts down", {}],
  ["Chitti restarts for an update", { forAnUpdate: true }],
] as const)
  test(`words still being judged when ${what} are kept once for after the restart, and no turn starts before it`, async () => {
    const first = boot();
    const c = await withBot(first.port);
    first.harnesses.claude.quick = first.harnesses.codex.quick = () => new Promise(() => {});
    const { callId, phone } = await calling(first.port, first.voice);
    await says(first.voice, phone, "Email Professor Lee that I'm sick.");
    c.send({ type: "call.end", botId: "school", callId });
    await phone.closed;
    const next = await first.restart(how);
    await until(() => next.harnesses.claude.heard.length > 0, "the request after the restart");
    await settle(200);
    expect(first.harnesses.claude.heard).toEqual([]);
    expect(next.harnesses.claude.heard).toHaveLength(1);
    expect(next.harnesses.claude.heard[0]).toContain("He hung up right after these words");
    expect(asked(next.chitti.log.state())).toEqual(["Email Professor Lee that I'm sick."]);
    const types = next.chitti.log.since(0).map((e) => e.type);
    expect(types.lastIndexOf("turn.started")).toBeGreaterThan(types.indexOf("queue.changed"));
    expect(types.filter((type) => type === "turn.started")).toHaveLength(1);
  });

test("an update waits for a live call, and can go ahead once he hangs up", async () => {
  const { port, voice, chitti, home } = boot();
  const c = await withBot(port);
  const { callId, phone } = await calling(port, voice);
  const ask = () => chitti.askToRestart(`Bearer ${threadToken(home)}`);
  expect(ask()).toEqual({ ready: false, waitingFor: ["school is on a call"] });
  c.send({ type: "call.end", botId: "school", callId });
  await phone.closed;
  expect(ask()!.waitingFor).not.toContain("school is on a call");
});

test("an update forced during a call parks the bot's work, and the call and the work both go on", async () => {
  const first = boot();
  const c = await withBot(first.port);
  const { callId, phone } = await calling(first.port, first.voice);
  await says(first.voice, phone, "browse: 30s");
  first.voice.emit({ type: "handoff", request: "browse: 30s" });
  await c.until((s) => !!s.bots.school!.turn);
  const next = await first.restart({ forAnUpdate: true });
  const back = await phoneOn(next.port, callId);
  await until(() => next.voice.said.length > 0, "the voice after the update");
  expect(next.voice.said[0]).toBe("Sorry, I dropped for a second. I'm back.");
  const s = next.chitti.log.state().bots.school!;
  expect(callOf(next.chitti.log.state(), "school").status).toBe("live");
  expect(s.turn).not.toBeNull();
  expect(asked(next.chitti.log.state())).toEqual(["browse: 30s"]);
  back.leave();
});

test("Interrupt before a card's question is heard: a yes then doesn't count, and the question is asked again", async () => {
  const { port, voice, chitti } = boot();
  const c = await withBot(port);
  const { phone } = await calling(port, voice);
  const questions = () => voice.said.filter((line) => line.includes("Say yes or no")).length;
  voice.onSay = (text) => (questions() > 1 ? text : null);
  const card = { action: "send", title: "Send the email?", details: [{ label: "To", value: "Lee" }] };
  void solAsks(port, chitti, "school", { ...card, site: "https://mail.example.test" });
  await until(() => questions() === 1, "the question");
  phone.signal({ type: "cut" });
  await settle(50);
  await says(voice, phone, "Yes.");
  expect(questions()).toBe(1);
  await until(() => questions() === 2, "the question again");
  const open = () => Object.values(c.state().cards).filter((found) => found.status === "open");
  expect(open()).toHaveLength(1);
  await until(() => phone.state() === "speaking", "the question to sound");
  await until(() => phone.state() === "listening", "the question to end");
  await settle(800);
  await says(voice, phone, "Yes.");
  await c.until(() => open().length === 0);
}, 15_000);

test("what the bot finished on a call is on its card before the call ends", async () => {
  const { port, voice, chitti } = boot();
  const c = await withBot(port);
  const { callId, phone } = await calling(port, voice);
  await says(voice, phone, "When is PS4 due?");
  voice.emit({ type: "handoff", request: "Find when PS4 is due." });
  await until(() => voice.said.length === 2 && phone.state() === "listening", "the result");
  await c.until(replied);
  c.send({ type: "call.end", botId: "school", callId });
  await phone.closed;
  await until(() => eventsOf({ chitti }).at(-1)?.type === "call.summary", "the call's summary");
  expect(
    eventsOf({ chitti })
      .slice(-3)
      .map((e) => e.type),
  ).toEqual(["call.did", "call.ended", "call.summary"]);
});

test("a voice that is refused for a moment is tried again, and what he said meanwhile is kept", async () => {
  const { port, voice, chitti } = boot();
  const c = await withBot(port);
  const { phone } = await calling(port, voice);
  await says(voice, phone, "When is PS4 due?");
  voice.failing = { why: "isn't answering" };
  voice.dies();
  await until(() => voice.briefs.length === 3, "a refused try");
  voice.failing = null;
  await until(() => voice.said.length > 1, "the voice to come back");
  expect(voice.said[1]).toBe("Sorry, I dropped for a second. I got that, I'm on it.");
  await c.until(replied);
  expect(asked(c.state())).toEqual(["When is PS4 due?"]);
  expect(callOf(chitti.log.state(), "school").status).toBe("live");
}, 10_000);

test("a voice that dies in the middle of a result leaves the whole result to the next one", async () => {
  const codex = new FakeVoice();
  const eleven = new FakeVoice("elevenlabs", "ElevenLabs");
  const { port } = boot([codex, eleven]);
  const c = await withBot(port);
  const { phone } = await calling(port, codex);
  codex.soundMs = 4_000;
  await says(codex, phone, "When is PS4 due?");
  codex.emit({ type: "handoff", request: "Find when PS4 is due." });
  await c.until(replied);
  await until(() => codex.said.length === 2 && phone.state() === "speaking", "the result");
  codex.dies();
  await until(() => eleven.said.length === 2, "the result from the next voice");
  expect(eleven.said).toEqual(["Sorry, I dropped for a second. I'm back.", codex.said[1]!]);
});

test("a voice that keeps refusing is tried four times, not forever, and the call says why it ended", async () => {
  const { port, voice, chitti } = boot();
  await withBot(port);
  const { phone } = await calling(port, voice);
  voice.failing = { why: "isn't answering" };
  voice.dies();
  await phone.closed;
  expect(voice.briefs.length).toBe(1 + 3);
  expect(eventsOf({ chitti }).at(-1)).toMatchObject({
    type: "call.ended",
    status: "failed",
    by: "no-voice",
    report: { voices: [{ voice: "Codex", left: "stopped answering" }] },
  });
}, 10_000);

test("a question that people near him talk over is asked again", async () => {
  const { port, voice, chitti } = boot();
  await withBot(port);
  const { phone } = await calling(port, voice);
  voice.soundMs = 4_000;
  const card = {
    action: "send",
    title: "Send the email?",
    details: [{ label: "To", value: "Lee" }],
    site: "https://mail.example.test",
  };
  void solAsks(port, chitti, "school", card);
  const questions = () => voice.said.filter((line) => line.includes("Say yes or no")).length;
  await until(() => questions() === 1 && phone.state() === "speaking", "the question");
  phone.talk();
  voice.emit({ type: "flush" });
  await until(() => questions() === 2, "the question again");
}, 15_000);

test("every call records the voice, the time to answer, each reply and who ended it, without his words", async () => {
  const { port, voice, chitti } = boot();
  const c = await withBot(port);
  const { callId, phone } = await calling(port, voice);
  phone.talk();
  phone.quiet();
  await settle(800);
  voice.speaks("It's at three.");
  await until(() => phone.running()?.firstSoundMs !== null);
  c.send({ type: "call.end", botId: "school", callId });
  await phone.closed;
  const events = eventsOf({ chitti });
  expect(events.find((e) => e.type === "call.answered")).toMatchObject({
    voice: "Codex",
    answeredMs: expect.any(Number),
  });
  const ended = events.at(-1)!;
  expect(ended).toMatchObject({
    type: "call.ended",
    by: "you",
    report: { answeredMs: expect.any(Number), voices: [{ voice: "Codex" }], skipped: [] },
  });
  if (ended.type !== "call.ended") throw new Error("the call should have ended");
  expect(ended.report!.repliesMs).toHaveLength(1);
  expect(JSON.stringify(ended)).not.toContain("three");
});

serialTest("a second call starts without checking the voices again first", async () => {
  const voice = new FakeVoice();
  let checks = 0;
  const { blocked } = voice;
  voice.blocked = async () => {
    checks++;
    if (checks > 1) await settle(1_500);
    return blocked.call(voice);
  };
  const { port } = boot([voice]);
  await withBot(port);
  await until(() => checks === 1, "the check at start");
  const from = Date.now();
  const { body } = await post(port, "/api/calls", { botId: "school" });
  expect(body.ok).toBe(true);
  expect(Date.now() - from).toBeLessThan(500);
});
