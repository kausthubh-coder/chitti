import { afterEach, expect, test } from "bun:test";
import type { SecretStore } from "../logins/keychain.ts";
import { AGENT, elevenLabsVoice } from "./elevenLabsVoice.ts";
import { tone } from "./fakeVoice.ts";
import { toBytes } from "./pcm.logic.ts";
import type { VoiceEvent } from "./voice.ts";

const KEY = "fixture-key";
const servers: { stop: (now: boolean) => void }[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.stop(true);
});

const store = (value: string | null) => ({ read: async () => value }) as unknown as SecretStore;
const base64 = (pcm: Int16Array) => Buffer.from(toBytes(pcm)).toString("base64");

async function until(check: () => unknown, what: string) {
  const deadline = Date.now() + 5_000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await Bun.sleep(5);
  }
}

const VOICES: object[] = [{ voice_id: "v2" }, { voice_id: "v1" }];

function elevenLabs(
  broken?: { status: number; body: string },
  voices = VOICES,
  agents: { agent_id: string; name: string }[] = [],
) {
  const created: Record<string, unknown>[] = [];
  const got: Record<string, unknown>[] = [];
  const far = { send: (_: unknown) => {}, close: (_reason = "") => {} };
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req, srv) {
      const { pathname, searchParams } = new URL(req.url);
      if (pathname === "/signed") return srv.upgrade(req) ? undefined : new Response(null, { status: 400 });
      if (broken) return new Response(broken.body, { status: broken.status });
      if (req.headers.get("xi-api-key") !== KEY) return new Response("bad key", { status: 401 });
      if (pathname === "/v1/voices") return Response.json({ voices });
      if (pathname === "/v1/convai/agents") {
        if (searchParams.has("search")) return Response.json({ agents: agents.slice(0, 1), has_more: false });
        const from = Number(searchParams.get("cursor") ?? 0);
        const next = from + Number(searchParams.get("page_size") ?? 30);
        const more = next < agents.length;
        return Response.json({
          agents: agents.slice(from, next),
          has_more: more,
          next_cursor: more ? `${next}` : null,
        });
      }
      if (pathname === "/v1/convai/agents/create") {
        const body = await req.json();
        created.push(body);
        agents.push({ agent_id: `agent${created.length}`, name: body.name });
        return Response.json({ agent_id: `agent${created.length}` });
      }
      if (pathname === "/v1/convai/conversation/get-signed-url" && searchParams.get("agent_id") === "agent1")
        return Response.json({ signed_url: `ws://127.0.0.1:${srv.port}/signed` });
      return new Response(null, { status: 404 });
    },
    websocket: {
      open(ws) {
        far.send = (message) => ws.send(JSON.stringify(message));
        far.close = (reason = "") => ws.close(1002, reason);
      },
      message(_ws, raw) {
        const message = JSON.parse(String(raw));
        got.push(message);
        if (message.type === "conversation_initiation_client_data")
          far.send({ type: "conversation_initiation_metadata" });
      },
    },
  });
  servers.push(server);
  return { api: `http://127.0.0.1:${server.port}`, created, got, far };
}

const brief = {
  callId: "c1",
  botId: "school",
  voice: "school",
  speed: "faster",
  language: "es",
  prompt: "You are school.",
  opener: "Hey, it's school.",
} as const;

test("an ElevenLabs call sets up one private agent, speaks as the bot and hands work to Chitti", async () => {
  const { api, created, got, far } = elevenLabs();
  const voice = elevenLabsVoice(store(KEY), api);
  expect(await voice.blocked()).toBeNull();
  const events: VoiceEvent[] = [];
  const line = await voice.open(brief, (event) => events.push(event));
  expect(created).toEqual([{ name: expect.stringMatching(/^Chitti calls /), ...AGENT }]);
  expect(got[0]).toEqual({
    type: "conversation_initiation_client_data",
    conversation_config_override: {
      agent: {
        prompt: { prompt: expect.stringMatching(/^You are school\.\n\n/) },
        first_message: "Hey, it's school.",
        language: "es",
      },
      tts: { speed: 1.15, voice_id: expect.stringMatching(/^v[12]$/) },
    },
  });

  far.send({ type: "ping", ping_event: { event_id: 7 } });
  far.send({ type: "user_transcript", user_transcription_event: { user_transcript: "Move my lab." } });
  far.send({
    type: "client_tool_call",
    client_tool_call: { tool_name: "hand_off", tool_call_id: "t1", parameters: { request: "Move his lab." } },
  });
  far.send({ type: "agent_response", agent_response_event: { agent_response: "On it." } });
  far.send({ type: "audio", audio_event: { audio_base_64: base64(tone(20)), event_id: 1 } });
  far.send({ type: "agent_response_complete" });
  await until(() => events.at(-1)?.type === "said" && events.length === 5, "the reply");
  expect(events).toEqual([
    { type: "said", role: "you", text: "Move my lab." },
    { type: "handoff", request: "Move his lab." },
    { type: "caption", role: "bot", text: "On it." },
    { type: "audio", pcm: tone(20) },
    { type: "said", role: "bot", text: "On it." },
  ]);

  line.hear(tone(20));
  line.say("Moved to Tuesday.", false);
  line.note("He typed something.");
  await until(() => got.length === 6, "the replies");
  expect(got.slice(1)).toEqual([
    { type: "pong", event_id: 7 },
    { type: "client_tool_result", tool_call_id: "t1", result: expect.any(String), is_error: false },
    { user_audio_chunk: base64(tone(20)) },
    { type: "user_message", text: "[Chitti] Tell him: Moved to Tuesday." },
    { type: "contextual_update", text: "He typed something." },
  ]);

  line.close();
  await voice.open(brief, () => {});
  await elevenLabsVoice(store(KEY), api).open(brief, () => {});
  expect(created).toHaveLength(1);
});

test("talking over it drops the sound it had already sent, and the record keeps only what he heard", async () => {
  const { api, far } = elevenLabs();
  const events: VoiceEvent[] = [];
  await elevenLabsVoice(store(KEY), api).open(brief, (event) => events.push(event));
  const sound = (event_id: number) =>
    far.send({ type: "audio", audio_event: { audio_base_64: base64(tone(20)), event_id } });
  far.send({ type: "agent_response", agent_response_event: { agent_response: "It moved to Tuesday at noon." } });
  sound(1);
  far.send({ type: "interruption", interruption_event: { event_id: 2 } });
  sound(2);
  far.send({
    type: "agent_response_correction",
    agent_response_correction_event: { corrected_agent_response: "It moved to..." },
  });
  sound(3);
  await until(() => events.filter((e) => e.type === "audio").length === 2, "the next sound");
  expect(events.map((e) => (e.type === "said" ? e.text : e.type))).toEqual([
    "caption",
    "audio",
    "flush",
    "It moved to...",
    "audio",
  ]);
});

test("work gets one short line: what it says after handing off is dropped, and its next answer is heard", async () => {
  const { api, got, far } = elevenLabs();
  const events: VoiceEvent[] = [];
  const line = await elevenLabsVoice(store(KEY), api).open(brief, (event) => events.push(event));
  const speaks = (text: string, ms: number) => {
    far.send({ type: "agent_response", agent_response_event: { agent_response: text } });
    far.send({
      type: "audio",
      audio_event: { audio_base_64: base64(tone(ms)), event_id: 1, alignment: { chars: [...text] } },
    });
  };
  far.send({ type: "user_transcript", user_transcription_event: { user_transcript: "Move my lab." } });
  speaks("On it, moving your lab.", 20);
  far.send({
    type: "client_tool_call",
    client_tool_call: { tool_name: "hand_off", tool_call_id: "t1", parameters: { request: "Move his lab." } },
  });
  speaks("Okay, I've passed that along.", 40);
  far.send({ type: "agent_response_complete" });
  await until(() => got.some((m) => m.type === "client_tool_result"), "the hand-off");
  line.say("Moved to Tuesday.", false);
  await until(() => got.some((m) => m.type === "user_message"), "the result");
  speaks("It's on Tuesday now.", 60);
  far.send({ type: "agent_response_complete" });
  await until(() => events.filter((e) => e.type === "said").length === 3, "the result to be said");
  expect(events).toEqual([
    { type: "said", role: "you", text: "Move my lab." },
    { type: "caption", role: "bot", text: "On it, moving your lab." },
    { type: "audio", pcm: tone(20) },
    { type: "handoff", request: "Move his lab." },
    { type: "said", role: "bot", text: "On it, moving your lab." },
    { type: "caption", role: "bot", text: "It's on Tuesday now." },
    { type: "audio", pcm: tone(60) },
    { type: "said", role: "bot", text: "It's on Tuesday now." },
  ]);
});

test("words meant for someone near him get no sound and no line, and the call learns they weren't for the bot", async () => {
  const { api, far } = elevenLabs();
  const events: VoiceEvent[] = [];
  await elevenLabsVoice(store(KEY), api).open(brief, (event) => events.push(event));
  far.send({ type: "user_transcript", user_transcription_event: { user_transcript: "Two coffees, please." } });
  for (const part of ["[q", "uiet]"])
    far.send({
      type: "audio",
      audio_event: { audio_base_64: base64(tone(20)), event_id: 1, alignment: { chars: [...part] } },
    });
  far.send({ type: "agent_response", agent_response_event: { agent_response: "[quiet]" } });
  far.send({ type: "agent_response_complete" });
  far.send({ type: "user_transcript", user_transcription_event: { user_transcript: "You there?" } });
  far.send({ type: "agent_response", agent_response_event: { agent_response: "" } });
  far.send({ type: "user_transcript", user_transcription_event: { user_transcript: "Hello?" } });
  await until(() => events.filter((e) => e.type === "said").length === 3, "his next words");
  expect(events).toEqual([
    { type: "said", role: "you", text: "Two coffees, please." },
    { type: "aside" },
    { type: "said", role: "you", text: "You there?" },
    { type: "said", role: "you", text: "Hello?" },
  ]);
});

for (const [language, text] of [
  ["Hindi", "नमस्ते, चेक कर रहा हूँ"],
  ["Tamil", "சரி, பார்க்கிறேன்"],
  ["Japanese", "はい、確認します"],
  ["Korean", "네, 확인할게요"],
  ["Chinese", "好的，我来看看"],
  ["a speech tag", "[warmly] Sure, checking."],
  ["a word that starts like the quiet one", "[quietly] Sure, checking."],
] as const)
  test(`a reply in ${language} is heard in full and isn't taken for silence`, async () => {
    const { api, far } = elevenLabs();
    const events: VoiceEvent[] = [];
    await elevenLabsVoice(store(KEY), api).open(brief, (event) => events.push(event));
    far.send({ type: "user_transcript", user_transcription_event: { user_transcript: "Check it." } });
    const chars = [...text];
    const parts = [chars.slice(0, 3), chars.slice(3)];
    for (const [i, part] of parts.entries())
      far.send({
        type: "audio",
        audio_event: { audio_base_64: base64(tone(20 * (i + 1))), event_id: 1, alignment: { chars: part } },
      });
    far.send({ type: "agent_response", agent_response_event: { agent_response: text } });
    far.send({ type: "agent_response_complete" });
    await until(() => events.at(-1)?.type === "said" && events.length > 2, "the reply");
    expect(events).toEqual([
      { type: "said", role: "you", text: "Check it." },
      { type: "audio", pcm: tone(20) },
      { type: "audio", pcm: tone(40) },
      { type: "caption", role: "bot", text },
      { type: "said", role: "bot", text },
    ]);
  });

test("once he stops talking the pause reaches ElevenLabs early, once, so the answer starts sooner", async () => {
  const { api, got } = elevenLabs();
  const line = await elevenLabsVoice(store(KEY), api).open(brief, () => {});
  const sentMs = () =>
    got.reduce(
      (ms, m) => ms + ("user_audio_chunk" in m ? Buffer.from(String(m.user_audio_chunk), "base64").length / 48 : 0),
      0,
    );
  const quiet = (times: number) => {
    for (let i = 0; i < times; i++) line.hear(new Int16Array(480));
  };
  quiet(20);
  line.hear(tone(20));
  quiet(12);
  line.note("before the pause");
  await until(() => got.some((m) => m.text === "before the pause"), "the first part");
  expect(sentMs()).toBe(660);
  quiet(1);
  line.note("after the pause");
  await until(() => got.some((m) => m.text === "after the pause"), "the pause");
  expect(sentMs()).toBe(1_380);
  quiet(40);
  line.note("later");
  await until(() => got.some((m) => m.text === "later"), "the rest");
  expect(sentMs()).toBe(2_180);
});

test("no key, a refused key, no credits and a dropped line each say why, and never name the key", async () => {
  expect(await elevenLabsVoice(store(null), "http://127.0.0.1:1").blocked()).toEqual({ why: "has no key" });
  const opening = (key: string, api: string) =>
    elevenLabsVoice(store(key), api)
      .open(brief, () => {})
      .catch((error) => error.blocked);
  expect(await opening("wrong", elevenLabs().api)).toEqual({ why: "didn't accept the key" });
  expect(await opening(KEY, elevenLabs({ status: 401, body: '{"status":"quota_exceeded"}' }).api)).toEqual({
    why: "is out of credits",
  });
  const { api, far } = elevenLabs();
  const events: VoiceEvent[] = [];
  await elevenLabsVoice(store(KEY), api).open(brief, (event) => events.push(event));
  far.close("This request exceeds your quota limit.");
  await until(() => events.length, "the line to close");
  expect(events).toEqual([{ type: "closed", blocked: { why: "is out of credits" } }]);
});

test("a voice ElevenLabs refuses in calls is never picked, and the bots on other voices keep theirs", async () => {
  const voiceOf = async (voices: object[], botId: string) => {
    const { api, got } = elevenLabs(undefined, voices);
    (await elevenLabsVoice(store(KEY), api).open({ ...brief, voice: botId }, () => {})).close();
    return (got[0] as { conversation_config_override: { tts: { voice_id: string } } }).conversation_config_override.tts
      .voice_id;
  };
  const bots = ["a", "b", "c", "jarvis"];
  const all = await Promise.all(bots.map((bot) => voiceOf(VOICES, bot)));
  expect(new Set(all)).toEqual(new Set(["v1", "v2"]));
  const moderated = [
    { voice_id: "v1", sharing: { live_moderation_enabled: true } },
    { voice_id: "v2", sharing: null },
  ];
  expect(await Promise.all(bots.map((bot) => voiceOf(moderated, bot)))).toEqual(bots.map(() => "v2"));
  const three = [...VOICES, { voice_id: "v3" }];
  const before = await Promise.all(bots.map((bot) => voiceOf(three, bot)));
  const after = await Promise.all(
    bots.map((bot) => voiceOf([...VOICES, { voice_id: "v3", sharing: { live_moderation_enabled: true } }], bot)),
  );
  expect(before).toContain("v3");
  expect(after).toEqual(before.map((voice) => (voice === "v3" ? "v1" : voice)));
});

test("a job he calls off is handed over with its name, and the voice is told it isn't stopped yet", async () => {
  const { api, got, far } = elevenLabs();
  const events: VoiceEvent[] = [];
  const line = await elevenLabsVoice(store(KEY), api).open(brief, (event) => events.push(event));
  expect(line.saysOpener).toBe(true);
  const parameters = { request: "Stop the taxi.", jobs: ["airport taxi"], kind: "stop" };
  far.send({
    type: "client_tool_call",
    client_tool_call: { tool_name: "hand_off", tool_call_id: "t1", parameters },
  });
  await until(() => got.length === 2, "the answer to the tool");
  expect(events).toEqual([{ type: "handoff", ...parameters, kind: "stop" }]);
  expect(got[1]).toEqual({
    type: "client_tool_result",
    tool_call_id: "t1",
    result:
      "Being stopped, not confirmed yet. Say in a few words that you're stopping it. The app tells you when it has stopped.",
    is_error: false,
  });
});

test("the agent is found before he calls, once, so the call itself doesn't wait for it", async () => {
  const { api, created } = elevenLabs();
  const voice = elevenLabsVoice(store(KEY), api);
  expect(await voice.blocked()).toBeNull();
  await until(() => created.length === 1, "the agent to be ready before any call");
  await voice.open(brief, () => {});
  expect(created).toHaveLength(1);

  const other = elevenLabs();
  const hurried = elevenLabsVoice(store(KEY), other.api);
  expect(await hurried.blocked()).toBeNull();
  await hurried.open(brief, () => {});
  expect(other.created).toHaveLength(1);
});

test("when he says nothing for a while, the turn ElevenLabs makes up for him has no line, sound or work", async () => {
  const { api, got, far } = elevenLabs();
  const events: VoiceEvent[] = [];
  const line = await elevenLabsVoice(store(KEY), api).open(brief, (event) => events.push(event));
  far.send({ type: "tentative_user_transcript", tentative_user_transcription_event: { user_transcript: "..." } });
  far.send({ type: "user_transcript", user_transcription_event: { user_transcript: "..." } });
  far.send({ type: "agent_response", agent_response_event: { agent_response: "Are you still there?" } });
  far.send({ type: "audio", audio_event: { audio_base_64: base64(tone(20)), event_id: 1 } });
  far.send({ type: "agent_response_complete" });
  far.send({ type: "user_transcript", user_transcription_event: { user_transcript: "Yes." } });
  far.send({ type: "agent_response", agent_response_event: { agent_response: "Good." } });
  far.send({ type: "audio", audio_event: { audio_base_64: base64(tone(20)), event_id: 2 } });
  far.send({ type: "agent_response_complete" });
  await until(() => events.at(-1)?.type === "said" && events.length >= 4, "the real answer");
  expect(events).toEqual([
    { type: "said", role: "you", text: "Yes." },
    { type: "caption", role: "bot", text: "Good." },
    { type: "audio", pcm: tone(20) },
    { type: "said", role: "bot", text: "Good." },
  ]);

  far.send({ type: "user_transcript", user_transcription_event: { user_transcript: "..." } });
  far.send({ type: "ping", ping_event: { event_id: 7 } });
  await until(() => got.some(({ type }) => type === "pong"), "the empty turn to arrive");
  line.say("Your taxi is booked.", false);
  far.send({ type: "agent_response", agent_response_event: { agent_response: "Your taxi is booked." } });
  far.send({ type: "agent_response_complete" });
  await until(() => events.length >= 6, "the result");
  expect(events.slice(4)).toEqual([
    { type: "caption", role: "bot", text: "Your taxi is booked." },
    { type: "said", role: "bot", text: "Your taxi is booked." },
  ]);
});

test("a quiet mark he talks over never shows up as something the bot said", async () => {
  const { api, far } = elevenLabs();
  const events: VoiceEvent[] = [];
  await elevenLabsVoice(store(KEY), api).open(brief, (event) => events.push(event));
  const heard = (text: string) =>
    far.send({ type: "user_transcript", user_transcription_event: { user_transcript: text } });
  heard("Sam, pass me the salt.");
  far.send({ type: "agent_response", agent_response_event: { agent_response: "[quiet]" } });
  far.send({ type: "interruption", interruption_event: { event_id: 1 } });
  far.send({
    type: "agent_response_correction",
    agent_response_correction_event: { corrected_agent_response: "[quiet..." },
  });
  heard("One more thing.");
  await until(() => events.filter((e) => e.type === "said").length >= 2 && events.at(-1)?.type === "said", "his words");
  expect(events).toEqual([
    { type: "said", role: "you", text: "Sam, pass me the salt." },
    { type: "aside" },
    { type: "flush" },
    { type: "said", role: "you", text: "One more thing." },
  ]);
});

test("after a restart a call uses the agent it already made, though ElevenLabs' search misses it", async () => {
  const others = Array.from({ length: 150 }, (_, i) => ({ agent_id: `other${i}`, name: `Chitti calls old${i}` }));
  const { api, created } = elevenLabs(undefined, VOICES, others);
  for (let start = 0; start < 3; start++) (await elevenLabsVoice(store(KEY), api).open(brief, () => {})).close();
  expect(created).toHaveLength(1);
});
