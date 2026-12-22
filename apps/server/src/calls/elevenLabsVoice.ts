import { z } from "zod";
import type { SecretStore } from "../logins/keychain.ts";
import { fromBytes, toBytes } from "./pcm.logic.ts";
import { type Blocked, type Voice, VoiceBlocked } from "./voice.ts";

export const API = "https://api.elevenlabs.io";
const HAND_OFF = "hand_off";
const FROM_APP = "[Chitti]";

export const AGENT = {
  conversation_config: {
    asr: { user_input_audio_format: "pcm_24000" },
    tts: { agent_output_audio_format: "pcm_24000" },
    turn: { turn_timeout: 30 },
    conversation: {
      max_duration_seconds: 7200,
      client_events: [
        "conversation_initiation_metadata",
        "ping",
        "audio",
        "interruption",
        "user_transcript",
        "tentative_user_transcript",
        "agent_response",
        "agent_response_correction",
        "agent_response_complete",
        "client_tool_call",
        "client_error",
      ],
    },
    agent: {
      first_message: "",
      prompt: {
        prompt: "Each call brings its own instructions.",
        llm: "claude-haiku-5-5",
        tools: [
          {
            type: "client",
            name: HAND_OFF,
            description:
              "Hand off one request from him: work, a look-up, a change, or any fact you don't have. The result comes later as a message.",
            expects_response: true,
            pre_tool_speech: "off",
            parameters: {
              type: "object",
              required: ["request"],
              properties: { request: { type: "string", description: "Everything he asked for, in plain words." } },
            },
          },
        ],
        built_in_tools: {
          skip_turn: {
            type: "system",
            name: "skip_turn",
            description: "Stay silent when he hasn't said anything to you.",
            params: { system_tool_type: "skip_turn" },
          },
        },
      },
    },
  },
  platform_settings: {
    auth: { enable_auth: true },
    privacy: { record_voice: false, delete_audio: true, delete_transcript_and_pii: true, retention_days: 0 },
    overrides: {
      conversation_config_override: {
        agent: { prompt: { prompt: true }, language: true },
        tts: { voice_id: true, speed: true },
      },
    },
  },
};

const SPEEDS = { slower: 0.85, normal: 1, faster: 1.15 };

const NAME = `Chitti calls ${Bun.hash(JSON.stringify(AGENT)).toString(36)}`;

const Voices = z.object({
  voices: z.array(
    z.object({
      voice_id: z.string(),
      sharing: z.object({ live_moderation_enabled: z.boolean().nullish() }).nullish(),
    }),
  ),
});

const HOW = [
  `Messages that start with ${FROM_APP} come from the app, not from him. Never mention them.`,
  `"${FROM_APP} Say exactly" means say that line word for word and nothing else. "${FROM_APP} Tell him" means tell him that in your own voice, with every fact, and add nothing.`,
  `Hand off with the ${HAND_OFF} tool.`,
].join("\n");

const Event = z.discriminatedUnion("type", [
  z.object({ type: z.literal("conversation_initiation_metadata") }),
  z.object({ type: z.literal("ping"), ping_event: z.object({ event_id: z.number() }) }),
  z.object({ type: z.literal("audio"), audio_event: z.object({ audio_base_64: z.string(), event_id: z.number() }) }),
  z.object({ type: z.literal("interruption"), interruption_event: z.object({ event_id: z.number() }) }),
  z.object({
    type: z.literal("tentative_user_transcript"),
    tentative_user_transcription_event: z.object({ user_transcript: z.string() }),
  }),
  z.object({
    type: z.literal("user_transcript"),
    user_transcription_event: z.object({ user_transcript: z.string() }),
  }),
  z.object({ type: z.literal("agent_response"), agent_response_event: z.object({ agent_response: z.string() }) }),
  z.object({
    type: z.literal("agent_response_correction"),
    agent_response_correction_event: z.object({ corrected_agent_response: z.string() }),
  }),
  z.object({ type: z.literal("agent_response_complete") }),
  z.object({
    type: z.literal("client_tool_call"),
    client_tool_call: z.object({
      tool_name: z.string(),
      tool_call_id: z.string(),
      parameters: z.record(z.string(), z.unknown()),
    }),
  }),
  z.object({
    type: z.literal("client_error"),
    error_event: z.object({ message: z.string().default(""), error_name: z.string() }),
  }),
]);

export function why(status: number, body: string): Blocked {
  if (/quota|credit|limit_exceeded|payment/i.test(body) || status === 402) return { why: "is out of credits" };
  if (status === 401 || status === 403) return { why: "didn't accept the key" };
  if (status === 429) return { why: "is at its limit" };
  return { why: "isn't answering", ...(body ? { detail: body.slice(0, 200) } : {}) };
}

const pick = (from: string, count: number) => {
  let hash = 0;
  for (const ch of from) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return hash % count;
};

function voiceFor(name: string, voices: z.infer<typeof Voices>["voices"]) {
  const first = pick(name, voices.length);
  return [...voices.slice(first), ...voices.slice(0, first)].find((voice) => !voice.sharing?.live_moderation_enabled);
}

export function elevenLabsVoice(key: SecretStore, api = API): Voice {
  let ready: { key: string; agentId: string; voices: z.infer<typeof Voices>["voices"] } | null = null;

  async function request<T>(secret: string, path: string, schema: z.ZodType<T>, body?: unknown): Promise<T> {
    const res = await fetch(`${api}${path}`, {
      method: body ? "POST" : "GET",
      headers: { "xi-api-key": secret, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new VoiceBlocked(why(res.status, await res.text()));
    return schema.parse(await res.json());
  }

  async function prepare(secret: string) {
    if (ready?.key === secret) return ready;
    const [{ agents }, { voices }] = await Promise.all([
      request(
        secret,
        `/v1/convai/agents?search=${encodeURIComponent(NAME)}`,
        z.object({ agents: z.array(z.object({ agent_id: z.string(), name: z.string() })) }),
      ),
      request(secret, "/v1/voices", Voices),
    ]);
    const agentId =
      agents.find((agent) => agent.name === NAME)?.agent_id ??
      (
        await request(secret, "/v1/convai/agents/create", z.object({ agent_id: z.string() }), {
          name: NAME,
          ...AGENT,
        })
      ).agent_id;
    ready = { key: secret, agentId, voices: voices.sort((a, b) => (a.voice_id < b.voice_id ? -1 : 1)) };
    return ready;
  }

  return {
    name: "elevenlabs",
    label: "ElevenLabs",
    cost: "Uses your ElevenLabs credits",
    async blocked() {
      return (await key.read()) ? null : { why: "has no key" };
    },
    async open({ prompt, voice, speed, language }, on) {
      const secret = await key.read();
      if (!secret) throw new VoiceBlocked({ why: "has no key" });
      const { agentId, voices } = await prepare(secret);
      const { signed_url } = await request(
        secret,
        `/v1/convai/conversation/get-signed-url?agent_id=${encodeURIComponent(agentId)}`,
        z.object({ signed_url: z.string() }),
      );
      const ws = new WebSocket(signed_url);
      const started = Promise.withResolvers<void>();
      let live = false;
      let over = false;
      let silentAfter = -1;
      let bot = "";
      let problem: Blocked | null = null;
      const send = (message: unknown) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
      };
      const finishBot = () => {
        if (bot) on({ type: "said", role: "bot", text: bot });
        bot = "";
      };
      const close = () => {
        over = true;
        ws.close();
      };

      ws.onopen = () =>
        send({
          type: "conversation_initiation_client_data",
          conversation_config_override: {
            agent: {
              prompt: { prompt: `${prompt}\n\n${HOW}` },
              ...(language === "auto" ? {} : { language }),
            },
            tts: {
              speed: SPEEDS[speed],
              voice_id: voiceFor(voice, voices)?.voice_id,
            },
          },
        });
      ws.onmessage = ({ data }) => {
        if (over) return;
        const parsed = Event.safeParse(JSON.parse(String(data)));
        if (!parsed.success) return;
        const event = parsed.data;
        switch (event.type) {
          case "conversation_initiation_metadata":
            live = true;
            started.resolve();
            return;
          case "ping":
            return send({ type: "pong", event_id: event.ping_event.event_id });
          case "audio":
            if (event.audio_event.event_id <= silentAfter) return;
            return on({ type: "audio", pcm: fromBytes(Buffer.from(event.audio_event.audio_base_64, "base64")) });
          case "interruption":
            silentAfter = event.interruption_event.event_id;
            return on({ type: "flush" });
          case "tentative_user_transcript":
            return on({
              type: "caption",
              role: "you",
              text: event.tentative_user_transcription_event.user_transcript,
            });
          case "user_transcript":
            finishBot();
            return on({ type: "said", role: "you", text: event.user_transcription_event.user_transcript });
          case "agent_response":
            finishBot();
            bot = event.agent_response_event.agent_response;
            return on({ type: "caption", role: "bot", text: bot });
          case "agent_response_correction":
            bot = event.agent_response_correction_event.corrected_agent_response;
            return finishBot();
          case "agent_response_complete":
            return finishBot();
          case "client_tool_call": {
            const { tool_name, tool_call_id, parameters } = event.client_tool_call;
            const known = tool_name === HAND_OFF && typeof parameters.request === "string";
            send({
              type: "client_tool_result",
              tool_call_id,
              result: known
                ? "Handed off. The result isn't here yet. Say in a few words that you're on it."
                : `There's no ${tool_name}.`,
              is_error: !known,
            });
            if (known) on({ type: "handoff", request: String(parameters.request) });
            return;
          }
          case "client_error":
            problem = why(0, `${event.error_event.error_name} ${event.error_event.message}`);
        }
      };
      ws.onclose = ({ reason }) => {
        if (over) return;
        over = true;
        const blocked = problem ?? why(0, reason);
        if (live) on({ type: "closed", blocked });
        else started.reject(new VoiceBlocked(blocked));
      };
      await started.promise;
      return {
        hear: (pcm) => send({ user_audio_chunk: Buffer.from(toBytes(pcm)).toString("base64") }),
        say: (text, exact) =>
          send({ type: "user_message", text: `${FROM_APP} ${exact ? "Say exactly" : "Tell him"}: ${text}` }),
        note: (text) => send({ type: "contextual_update", text }),
        close,
      };
    },
  };
}
