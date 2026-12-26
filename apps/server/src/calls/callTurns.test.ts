import { expect } from "bun:test";
import type { FakeHarness } from "../harness/fakeHarness.ts";
import { serialTest, concurrentTest as test } from "../testFixtures.ts";
import {
  asked,
  boot,
  calling,
  callOf,
  lines,
  type Phone,
  replied,
  says,
  settle,
  until,
  withBot,
} from "./callAppFixture.ts";
import type { FakeVoice } from "./fakeVoice.ts";
import { LONGEST_WAIT_MS } from "./floor.logic.ts";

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

serialTest(
  "a result is said within the longest wait while people keep talking near him",
  async () => {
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
  },
  20_000,
);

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

serialTest(
  "a request starts within five seconds while people keep talking near him",
  async () => {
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
  },
  20_000,
);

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
