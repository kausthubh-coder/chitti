import type { CallReply } from "@chitti/core/protocol";
import { client } from "../../lib/store";

export type CallPhase = "idle" | "connecting" | "live" | "error";

export type CallSession = {
  phase: CallPhase;
  botId: string | null;
  callId: string | null;
  muted: boolean;
  minimized: boolean;
  error: string | null;
};

const IDLE: CallSession = { phase: "idle", botId: null, callId: null, muted: false, minimized: false, error: null };

let session: CallSession = IDLE;
const listeners = new Set<() => void>();
let pc: RTCPeerConnection | null = null;
let mic: MediaStream | null = null;
let audio: HTMLAudioElement | null = null;
let meter: { ctx: AudioContext; analyser: AnalyserNode; data: Uint8Array<ArrayBuffer> } | null = null;
let told = false;

function set(next: Partial<CallSession>) {
  session = { ...session, ...next };
  for (const listener of listeners) listener();
}

async function postJson(path: string, body: unknown): Promise<CallReply> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return (await res.json().catch(() => ({ ok: false, error: `The Mac answered ${res.status}.` }))) as CallReply;
}

function gathered(peer: RTCPeerConnection, ms: number) {
  if (peer.iceGatheringState === "complete") return Promise.resolve();
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    peer.addEventListener("icegatheringstatechange", () => {
      if (peer.iceGatheringState !== "complete") return;
      clearTimeout(timer);
      resolve();
    });
  });
}

function listen(stream: MediaStream) {
  audio ??= new Audio();
  audio.autoplay = true;
  audio.srcObject = stream;
  audio.play().catch(() => {});
  try {
    const ctx = new AudioContext();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    ctx.createMediaStreamSource(stream).connect(analyser);
    meter = { ctx, analyser, data: new Uint8Array(new ArrayBuffer(analyser.fftSize)) };
  } catch {
    meter = null;
  }
}

function cleanup() {
  pc?.close();
  pc = null;
  for (const track of mic?.getTracks() ?? []) track.stop();
  mic = null;
  if (audio) audio.srcObject = null;
  meter?.ctx.close().catch(() => {});
  meter = null;
  told = false;
}

function friendly(error: unknown) {
  if (!navigator.mediaDevices)
    return "Calls only work on Chitti's https address. Open it from your tailnet and try again.";
  if (error instanceof DOMException && (error.name === "NotAllowedError" || error.name === "SecurityError"))
    return "Chitti needs your microphone for calls. Allow it in the browser and try again.";
  if (error instanceof DOMException && error.name === "NotFoundError") return "No microphone found.";
  if (error instanceof TypeError) return "Can't reach the Mac.";
  return error instanceof Error ? error.message : String(error);
}

async function connect(botId: string, callId: string | null, post: (sdp: string) => Promise<CallReply>) {
  cleanup();
  set({ ...IDLE, phase: "connecting", botId, callId });
  try {
    mic = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    const peer = new RTCPeerConnection();
    pc = peer;
    for (const track of mic.getTracks()) peer.addTrack(track, mic);
    peer.createDataChannel("oai-events");
    peer.ontrack = (e) => listen(e.streams[0] ?? new MediaStream([e.track]));
    peer.onconnectionstatechange = () => {
      if (pc !== peer) return;
      if (peer.connectionState === "connected") {
        set({ phase: "live" });
        if (!told && session.callId) {
          told = true;
          fetch(`/api/calls/${session.callId}/connected`, {
            method: "POST",
            headers: { "content-type": "application/json" },
          }).catch(() => {});
        }
      }
      if (peer.connectionState === "failed") {
        hangUp();
        set({ phase: "error", error: "The call dropped." });
      }
    };
    await peer.setLocalDescription(await peer.createOffer());
    await gathered(peer, 1500);
    const reply = await post(peer.localDescription?.sdp ?? "");
    if (!reply.ok) throw new Error(reply.error);
    if (pc !== peer) return;
    set({ callId: reply.callId });
    await peer.setRemoteDescription({ type: "answer", sdp: reply.sdp });
  } catch (error) {
    const callIdNow = session.callId;
    cleanup();
    if (callIdNow) client.send({ type: "call.end", botId, callId: callIdNow }).catch(() => {});
    set({ ...IDLE, phase: "error", botId, error: friendly(error) });
  }
}

function hangUp() {
  const { botId, callId } = session;
  cleanup();
  if (botId && callId) client.send({ type: "call.end", botId, callId }).catch(() => {});
}

export const calls = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  get: () => session,
  start(botId: string) {
    if (session.phase === "connecting" || session.phase === "live") return;
    connect(botId, null, (sdp) => postJson("/api/calls", { botId, sdp }));
  },
  answer(botId: string, callId: string) {
    if (session.phase === "live" || session.phase === "connecting") hangUp();
    connect(botId, callId, (sdp) => postJson(`/api/calls/${callId}/answer`, { sdp }));
  },
  end() {
    hangUp();
    set(IDLE);
  },
  ended() {
    cleanup();
    set(IDLE);
  },
  dismiss() {
    if (session.phase === "error") set(IDLE);
  },
  toggleMute() {
    const muted = !session.muted;
    for (const track of mic?.getAudioTracks() ?? []) track.enabled = !muted;
    set({ muted });
  },
  minimize(minimized: boolean) {
    set({ minimized });
  },
  level() {
    if (!meter) return 0;
    meter.analyser.getByteTimeDomainData(meter.data);
    let sum = 0;
    for (const v of meter.data) sum += ((v - 128) / 128) ** 2;
    return Math.min(1, Math.sqrt(sum / meter.data.length) * 4);
  },
};
