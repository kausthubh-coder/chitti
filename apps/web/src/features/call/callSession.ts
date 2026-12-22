import type { CallCaptions, CallVoiceState } from "@chitti/core/call.logic";
import { CallEvent, CallReply, type CallRunning, type CallSignal, SESSION_EXPIRED_CODE } from "@chitti/core/protocol";
import { client } from "../../lib/store";
import { type CallAudio, type CallLevels, openCallAudio } from "./callAudio";

export type CallPhase = "idle" | "connecting" | "live" | "error";

export type CallPanel = "transcript" | "settings" | "none";

export type CallSession = {
  phase: CallPhase;
  botId: string | null;
  callId: string | null;
  muted: boolean;
  panel: CallPanel;
  next: { botId: string; callId: string | null } | null;
  error: string | null;
  noVoice: boolean;
  voice: CallVoiceState;
  activity: string | null;
  captions: CallCaptions;
  running: CallRunning | null;
  reconnecting: boolean;
  notice: string | null;
};

const IDLE: CallSession = {
  phase: "idle",
  botId: null,
  callId: null,
  muted: false,
  panel: "none",
  next: null,
  error: null,
  noVoice: false,
  voice: "listening",
  activity: null,
  captions: {},
  running: null,
  reconnecting: false,
  notice: null,
};

const REJOIN_MS = 1000;
const NOTICE_MS = 8000;
const SILENT: CallLevels = { bot: 0, you: 0 };

let session: CallSession = IDLE;
const listeners = new Set<() => void>();
let generation = 0;
let audio: CallAudio | null = null;
let line: WebSocket | null = null;
let noticeTimer: ReturnType<typeof setTimeout> | undefined;

function set(next: Partial<CallSession>) {
  session = { ...session, ...next };
  for (const listener of listeners) listener();
}

async function post(path: string, body: unknown): Promise<CallReply> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json", "x-chitti": "1" },
    body: JSON.stringify(body),
  }).catch(() => null);
  if (!res) return { ok: false, error: "Can't reach the Mac." };
  return CallReply.parse(await res.json().catch(() => ({ ok: false, error: `The Mac answered ${res.status}.` })));
}

function friendly(error: unknown) {
  if (!navigator.mediaDevices)
    return "Calls only work on Chitti's https address. Open it from your tailnet and try again.";
  if (error instanceof DOMException && (error.name === "NotAllowedError" || error.name === "SecurityError"))
    return "Chitti needs your microphone for calls. Allow it in the browser and try again.";
  if (error instanceof DOMException && error.name === "NotFoundError") return "No microphone found.";
  return error instanceof Error ? error.message : String(error);
}

function send(data: ArrayBuffer | CallSignal) {
  if (line?.readyState !== WebSocket.OPEN) return;
  line.send(data instanceof ArrayBuffer ? data : JSON.stringify(data));
}

function notice(text: string) {
  clearTimeout(noticeTimer);
  set({ notice: text });
  noticeTimer = setTimeout(() => session.notice === text && set({ notice: null }), NOTICE_MS);
}

function cleanup() {
  generation++;
  clearTimeout(noticeTimer);
  line?.close();
  line = null;
  audio?.close();
  audio = null;
}

function failed(botId: string, error: string, noVoice = false) {
  cleanup();
  set({ ...IDLE, phase: "error", botId, error, noVoice });
}

function onEvent(event: CallEvent) {
  switch (event.type) {
    case "state":
      return set({ voice: event.state, activity: event.activity ?? null });
    case "caption":
      return set({ captions: { ...session.captions, [event.role]: event.text } });
    case "flush":
      return audio?.flush();
    case "running":
      return set({ running: event.running });
    case "switched":
      return notice(event.text);
    case "ended":
      if (event.error && session.botId) return failed(session.botId, event.error, event.noVoice);
      cleanup();
      set(IDLE);
  }
}

function join(callId: string) {
  const mine = generation;
  const ws = new WebSocket(`${location.origin.replace(/^http/, "ws")}/api/calls/${callId}/audio`);
  ws.binaryType = "arraybuffer";
  line = ws;
  ws.onopen = () => set({ reconnecting: false });
  ws.onmessage = ({ data }) => {
    if (generation !== mine || line !== ws) return;
    if (typeof data === "string") onEvent(CallEvent.parse(JSON.parse(data)));
    else audio?.play(data);
  };
  ws.onclose = ({ code }) => {
    if (generation !== mine || line !== ws) return;
    if (code === SESSION_EXPIRED_CODE) return join(callId);
    set({ reconnecting: true, captions: {} });
    setTimeout(() => generation === mine && join(callId), REJOIN_MS);
  };
}

async function connect(botId: string, callId: string | null) {
  cleanup();
  const mine = generation;
  set({ ...IDLE, phase: "connecting", botId, callId });
  try {
    const opened = await openCallAudio({
      wanted: () => generation === mine,
      heard: send,
      played: (ms) => send({ type: "played", ms }),
      lost: () => {
        hangUp();
        failed(botId, "Your microphone stopped, so the call ended.");
      },
    });
    if (!opened) return;
    if (generation !== mine) return opened.close();
    audio = opened;
    audio.mute(session.muted);
    const reply = callId ? await post(`/api/calls/${callId}/answer`, {}) : await post("/api/calls", { botId });
    if (!reply.ok) {
      if (generation === mine) failed(botId, reply.error, reply.noVoice);
      return;
    }
    if (generation !== mine) {
      client.send({ type: "call.end", botId, callId: reply.callId }).catch(() => {});
      return;
    }
    set({ callId: reply.callId, phase: "live" });
    join(reply.callId);
  } catch (error) {
    if (generation === mine) failed(botId, friendly(error));
  }
}

function hangUp() {
  const { botId, callId } = session;
  cleanup();
  if (botId && callId) client.send({ type: "call.end", botId, callId }).catch(() => {});
}

const onCall = () => session.phase === "connecting" || session.phase === "live";

export const calls = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  get: () => session,
  start(botId: string) {
    if (!onCall()) connect(botId, null);
    else if (session.botId !== botId) set({ next: { botId, callId: null } });
  },
  answer(botId: string, callId: string) {
    if (onCall()) set({ next: { botId, callId } });
    else connect(botId, callId);
  },
  takeNext() {
    const { next } = session;
    if (!next) return;
    hangUp();
    set(IDLE);
    if (next.callId) calls.answer(next.botId, next.callId);
    else calls.start(next.botId);
  },
  keepCall() {
    set({ next: null });
  },
  end() {
    hangUp();
    set(IDLE);
  },
  ended() {
    if (session.phase !== "live") return;
    cleanup();
    set(IDLE);
  },
  dismiss() {
    if (session.phase === "error") set(IDLE);
  },
  interrupt() {
    audio?.flush();
    send({ type: "cut" });
  },
  toggleMute() {
    const muted = !session.muted;
    audio?.mute(muted);
    set({ muted });
  },
  show(panel: CallPanel) {
    set({ panel });
  },
  output: () => audio?.output ?? null,
  levels: () => audio?.levels() ?? SILENT,
};
