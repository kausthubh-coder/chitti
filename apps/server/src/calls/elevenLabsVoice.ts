import { z } from "zod";
import type { SecretStore } from "../logins/keychain.ts";
import { hearRoom, newRoom } from "./floor.logic.ts";
import type { JobKind } from "./jobs.logic.ts";
import { fromBytes, levelOf, pcmMs, samplesIn, toBytes } from "./pcm.logic.ts";
import { type Blocked, type Voice, VoiceBlocked } from "./voice.ts";

export const API = "https://api.elevenlabs.io";
const HAND_OFF = "hand_off";
const SILENCE = "skip_turn";
const QUIET = "[quiet]";
const FROM_APP = "[Chitti]";
const PAUSE_MS = 250;
const PAUSE_ADDED_MS = 700;

export const AGENT = {
  conversation_config: {
    asr: { user_input_audio_format: "pcm_24000" },
    tts: { agent_output_audio_format: "pcm_24000" },
    turn: { turn_timeout: 30, speculative_turn: true },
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
        reasoning_effort: "low",
        tools: [
          {
            type: "client",
            name: HAND_OFF,
            description:
              "Hand off one request from him: work, a look-up, a change, or any fact you don't have. The result comes later as a message.",
            expects_response: true,
            pre_tool_speech: "force",
            parameters: {
              type: "object",
              required: ["request", "jobs", "kind"],
              properties: {
                request: { type: "string", description: "Everything he asked for, in plain words." },
                jobs: {
                  type: "array",
                  description:
                    'A short name for each separate job in it, two to four words, like "lab report date". For a change or a stop, the name the job already has.',
                  items: { type: "string", description: "One job's short name." },
                },
                kind: {
                  type: "string",
                  enum: ["new", "change", "stop"],
                  description: "new starts work. change corrects or adds to a job under way. stop calls a job off.",
                },
              },
            },
          },
          {
            type: "system",
            name: SILENCE,
            description: "Say nothing this turn: you already said you're on it.",
            params: { system_tool_type: "skip_turn" },
          },
        ],
      },
    },
  },
  platform_settings: {
    auth: { enable_auth: true },
    privacy: { record_voice: false, delete_audio: true, delete_transcript_and_pii: true, retention_days: 0 },
    overrides: {
      conversation_config_override: {
        agent: { prompt: { prompt: true }, first_message: true, language: true },
        tts: { voice_id: true, speed: true },
      },
    },
  },
};

const SPEEDS = { slower: 0.85, normal: 1, faster: 1.15 };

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
  `Hand off with the ${HAND_OFF} tool. Your one short line comes first, in the same reply, then the tool. After ${HAND_OFF} answers, call ${SILENCE} and say nothing.`,
  `This is an open line, so you sometimes hear him talk to people near him, or them talking. Answer everything he says to you: questions, work, small talk, thanks, and sentences with pauses in them. "Tell Sam I'm late" and "ask Ana for the file" are work for you. So is a sentence that goes on from what he just asked, like "and ask her to bring it", "for the second week" or "actually, make that Friday": hand off what changes. Calling something off, like "never mind the taxi", is work too: hand it off as a stop, with the job's name, and say you're stopping it. Only when the words are clearly for or from someone else, the whole reply is the one word ${QUIET} and nothing else: he speaks to another person by name, orders something, talks about what's around him, or a stranger, a TV or an announcement speaks. When it could be for you, answer. "Thanks", "nice" and "that's good to hear" are for you unless he was just talking to someone else: answer in a word or two. Never say that something wasn't for you. Your line to him only names the job, like "On it, Friday then." It never says that something is new, a change or a follow-up, or that you pass it along.`,
].join("\n");

const Event = z.discriminatedUnion("type", [
  z.object({ type: z.literal("conversation_initiation_metadata") }),
  z.object({ type: z.literal("ping"), ping_event: z.object({ event_id: z.number() }) }),
  z.object({
    type: z.literal("audio"),
    audio_event: z.object({
      audio_base_64: z.string(),
      event_id: z.number(),
      alignment: z.object({ chars: z.array(z.string()) }).nullish(),
    }),
  }),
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

const Agents = z.object({
  agents: z.array(z.object({ agent_id: z.string(), name: z.string() })),
  has_more: z.boolean().nullish(),
  next_cursor: z.string().nullish(),
});
const HandOff = z.object({
  request: z.string(),
  jobs: z.array(z.string()).optional().catch(undefined),
  kind: z.enum(["new", "change", "stop"]).optional().catch(undefined),
});

function handedOff(kind: JobKind | undefined, saidSo: boolean): string {
  const now = kind === "stop" ? "Being stopped, not confirmed yet." : "Started, not done yet.";
  const next = saidSo
    ? `He already heard you say so. Call ${SILENCE} now and say nothing.`
    : `Say in a few words that you're ${kind === "stop" ? "stopping it" : "on it"}.`;
  return `${now} ${next} ${kind === "stop" ? "The app tells you when it has stopped." : "The result comes later as a message."}`;
}

const wordsOf = (text: string) => text.replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();
const maybeQuiet = (start: string) => QUIET.startsWith(start.slice(0, QUIET.length).toLowerCase());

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

export function elevenLabsVoice(key: SecretStore, api = API, agent: object = AGENT): Voice {
  const name = `Chitti calls ${Bun.hash(JSON.stringify(agent)).toString(36)}`;
  type Ready = { agentId: string; voices: z.infer<typeof Voices>["voices"] };
  let ready: { key: string; found: Promise<Ready> } | null = null;

  async function request<T>(secret: string, path: string, schema: z.ZodType<T>, body?: unknown): Promise<T> {
    const res = await fetch(`${api}${path}`, {
      method: body ? "POST" : "GET",
      headers: { "xi-api-key": secret, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new VoiceBlocked(why(res.status, await res.text()));
    return schema.parse(await res.json());
  }

  function prepare(secret: string): Promise<Ready> {
    if (ready?.key === secret) return ready.found;
    const found = find(secret);
    ready = { key: secret, found };
    found.catch(() => {
      if (ready?.found === found) ready = null;
    });
    return found;
  }

  async function agentNamed(secret: string): Promise<string | undefined> {
    let cursor = "";
    while (true) {
      const page = await request(
        secret,
        `/v1/convai/agents?page_size=100${cursor && `&cursor=${encodeURIComponent(cursor)}`}`,
        Agents,
      );
      const found = page.agents.find((made) => made.name === name);
      if (found || !page.has_more || !page.next_cursor) return found?.agent_id;
      cursor = page.next_cursor;
    }
  }

  async function find(secret: string): Promise<Ready> {
    const [made, { voices }] = await Promise.all([agentNamed(secret), request(secret, "/v1/voices", Voices)]);
    const agentId =
      made ??
      (
        await request(secret, "/v1/convai/agents/create", z.object({ agent_id: z.string() }), {
          name,
          ...agent,
        })
      ).agent_id;
    return { agentId, voices: voices.sort((a, b) => (a.voice_id < b.voice_id ? -1 : 1)) };
  }

  return {
    name: "elevenlabs",
    label: "ElevenLabs",
    thinks: "Claude",
    cost: "Uses your ElevenLabs credits",
    async blocked() {
      const secret = await key.read();
      if (!secret) return { why: "has no key" };
      prepare(secret).catch(() => {});
      return null;
    },
    async open({ prompt, voice, speed, language, opener }, on) {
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
      let voiced = "";
      let lineEnds: number | null = null;
      let muted = false;
      let unprompted = false;
      let unsure: Int16Array[] = [];
      let room = newRoom();
      let pause: Int16Array[] | null = null;
      let problem: Blocked | null = null;
      const send = (message: unknown) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
      };
      const finishBot = () => {
        if (bot) on({ type: "said", role: "bot", text: bot });
        bot = "";
      };
      const newTurn = () => {
        voiced = "";
        lineEnds = null;
        muted = false;
        unprompted = false;
        unsure = [];
      };
      const hear = (pcm: Int16Array) => send({ user_audio_chunk: Buffer.from(toBytes(pcm)).toString("base64") });
      const addPause = (quiet: Int16Array[]) => {
        for (let added = 0, i = 0; added < samplesIn(PAUSE_ADDED_MS); i++) {
          const pcm = quiet[i % quiet.length]!;
          hear(pcm);
          added += pcm.length;
        }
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
              ...(opener ? { first_message: opener } : {}),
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
          case "audio": {
            const { audio_base_64, event_id, alignment } = event.audio_event;
            const chars = alignment?.chars.join("") ?? "";
            if (chars && lineEnds !== null && voiced.length >= lineEnds) muted = true;
            voiced += chars;
            if (event_id <= silentAfter || muted || unprompted) return;
            const pcm = fromBytes(Buffer.from(audio_base_64, "base64"));
            if (voiced && maybeQuiet(voiced)) return void unsure.push(pcm);
            for (const held of unsure.splice(0)) on({ type: "audio", pcm: held });
            return on({ type: "audio", pcm });
          }
          case "interruption":
            silentAfter = event.interruption_event.event_id;
            return on({ type: "flush" });
          case "tentative_user_transcript":
            if (!wordsOf(event.tentative_user_transcription_event.user_transcript)) return;
            return on({
              type: "caption",
              role: "you",
              text: event.tentative_user_transcription_event.user_transcript,
            });
          case "user_transcript":
            finishBot();
            newTurn();
            unprompted = !wordsOf(event.user_transcription_event.user_transcript);
            if (unprompted) return;
            return on({ type: "said", role: "you", text: event.user_transcription_event.user_transcript });
          case "agent_response":
            if (lineEnds !== null || unprompted) return;
            finishBot();
            if (["quiet", "silence"].includes(wordsOf(event.agent_response_event.agent_response)))
              return on({ type: "aside" });
            if (!wordsOf(event.agent_response_event.agent_response)) return;
            bot = event.agent_response_event.agent_response;
            return on({ type: "caption", role: "bot", text: bot });
          case "agent_response_correction":
            if (unprompted) return;
            bot = event.agent_response_correction_event.corrected_agent_response;
            if (maybeQuiet(bot.replace(/[.…]+$/, ""))) bot = "";
            return finishBot();
          case "agent_response_complete":
            return finishBot();
          case "client_tool_call": {
            const { tool_name, tool_call_id, parameters } = event.client_tool_call;
            const handed = tool_name === HAND_OFF ? HandOff.safeParse(parameters).data : undefined;
            send({
              type: "client_tool_result",
              tool_call_id,
              result: handed ? handedOff(handed.kind, !!bot) : `There's no ${tool_name}.`,
              is_error: !handed,
            });
            if (handed && bot) lineEnds = bot.trim().length;
            if (handed) on({ type: "handoff", ...handed });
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
        saysOpener: !!opener,
        hear: (pcm) => {
          hear(pcm);
          const heard = hearRoom(room, levelOf(pcm));
          room = heard.room;
          if (heard.loud) pause = [];
          else if (pause) {
            pause.push(pcm);
            if (pcmMs(pause.reduce((sum, quiet) => sum + quiet.length, 0)) < PAUSE_MS) return;
            addPause(pause);
            pause = null;
          }
        },
        say: (text, exact) => {
          newTurn();
          send({ type: "user_message", text: `${FROM_APP} ${exact ? "Say exactly" : "Tell him"}: ${text}` });
        },
        note: (text) => send({ type: "contextual_update", text }),
        close,
      };
    },
  };
}
