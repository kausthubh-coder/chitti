import { Database } from "bun:sqlite";
import { expect, spyOn } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AppState, ChittiEvent } from "@chitti/core/protocol";
import { applyEvent, emptyState, summarize } from "@chitti/core/state.logic";
import { serialTest, concurrentTest as test } from "../testFixtures.ts";
import {
  asked,
  boot,
  calling,
  callOf,
  extensionEmail,
  lines,
  post,
  replied,
  says,
  settle,
  solAsks,
  until,
  withBot,
} from "./callAppFixture.ts";
import { phoneOn } from "./callFixture.ts";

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

serialTest("Interrupt silences the rest of what it's saying, and the next thing it says is heard", async () => {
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

test("a restart keeps a live call open for him, ends a ringing one once, and replays to the same state", async () => {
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
  expect(state.bots.school!.call).toMatchObject({ id: live.callId, status: "live" });
  expect(callOf(state, "inbox").status).toBe("missed");
  expect(callOf(state, "school")).toMatchObject({ id: live.callId, status: "live", lines: before });
  const events = next.chitti.log.since(0);
  expect(events.filter((e) => e.type === "call.ended")).toHaveLength(1);
  const replay = events.map((e) => ChittiEvent.parse(e)).reduce(applyEvent, emptyState());
  expect(replay.bots.school).toEqual(state.bots.school!);
  expect(next.voice.briefs).toEqual([]);
  const back = await phoneOn(next.port, live.callId);
  await until(() => next.voice.said.length === 1, "the voice to come back");
  expect(next.voice.said).toEqual(["Sorry, I dropped for a second. I'm back."]);
  expect(next.voice.briefs[0]!.prompt).toContain("Him: Check the fall schedule.");
  expect(back.events.some((e) => e.type === "ended")).toBe(false);
});
