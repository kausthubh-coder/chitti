import { CALL_POSITION_BYTES } from "@chitti/core/protocol";
import worklet from "./callAudio.worklet.js?url&no-inline";

const SILENT_MIC_MS = 4000;

export type CallLevels = { bot: number; you: number };

export type CallOutput = { chosen(): string; use(deviceId: string): Promise<void> };

export type CallAudio = {
  play(frame: ArrayBuffer): void;
  flush(): void;
  mute(muted: boolean): void;
  output: CallOutput | null;
  levels(): CallLevels;
  close(): void;
};

function outputOf(ctx: AudioContext & { setSinkId?: (id: string) => Promise<void> }): CallOutput | null {
  if (!ctx.setSinkId) return null;
  let chosen = "default";
  return {
    chosen: () => chosen,
    async use(deviceId) {
      await ctx.setSinkId?.(deviceId === "default" ? "" : deviceId);
      chosen = deviceId;
    },
  };
}

function openMicrophone() {
  return navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
}

export async function openCallAudio(on: {
  heard: (pcm: ArrayBuffer) => void;
  played: (position: number) => void;
  lost: () => void;
  wanted: () => boolean;
}): Promise<CallAudio | null> {
  let stream = await openMicrophone();
  if (!on.wanted()) {
    for (const track of stream.getTracks()) track.stop();
    return null;
  }
  const ctx = new AudioContext();
  let mic = 0;
  let speaker = 0;
  let muted = false;
  let closed = false;
  let silentSince: number | null = performance.now();
  let position = 0;
  const stop = () => {
    for (const track of stream.getTracks()) {
      track.onended = null;
      track.stop();
    }
  };
  const resume = () => {
    if (ctx.state !== "running") ctx.resume().catch(() => {});
  };
  try {
    await ctx.resume();
    await ctx.audioWorklet.addModule(worklet);
  } catch (error) {
    stop();
    ctx.close().catch(() => {});
    throw error;
  }
  const input = new AudioWorkletNode(ctx, "call-mic", {
    numberOfOutputs: 0,
    channelCount: 1,
    channelCountMode: "explicit",
  });
  const output = new AudioWorkletNode(ctx, "call-speaker", { numberOfInputs: 0 });
  output.connect(ctx.destination);
  let source: MediaStreamAudioSourceNode;

  function use(next: MediaStream) {
    source?.disconnect();
    stop();
    stream = next;
    for (const track of stream.getAudioTracks()) {
      track.enabled = !muted;
      track.onended = reopen;
    }
    source = ctx.createMediaStreamSource(stream);
    source.connect(input);
  }

  async function reopen() {
    silentSince = null;
    const next = await openMicrophone().catch(() => null);
    if (closed) {
      for (const track of next?.getTracks() ?? []) track.stop();
      return;
    }
    if (next) use(next);
    else if (stream.getAudioTracks().every((track) => track.readyState === "ended")) on.lost();
  }

  input.port.onmessage = ({ data }: MessageEvent<{ pcm: ArrayBuffer; level: number }>) => {
    mic = data.level;
    on.heard(data.pcm);
    if (silentSince === null || muted) return;
    if (mic > 0) silentSince = null;
    else if (performance.now() - silentSince > SILENT_MIC_MS) reopen();
  };
  output.port.onmessage = ({ data }: MessageEvent<{ position: number; level: number }>) => {
    speaker = data.level;
    if (data.position === position) return;
    position = data.position;
    on.played(position);
  };
  document.addEventListener("visibilitychange", resume);
  source = ctx.createMediaStreamSource(stream);
  source.connect(input);
  for (const track of stream.getAudioTracks()) track.onended = reopen;

  return {
    play(frame) {
      const pcm = frame.slice(CALL_POSITION_BYTES);
      output.port.postMessage({ pcm, position: new DataView(frame).getUint32(0, true) }, [pcm]);
    },
    flush: () => output.port.postMessage("flush"),
    mute(next) {
      muted = next;
      if (silentSince !== null) silentSince = performance.now();
      for (const track of stream.getAudioTracks()) track.enabled = !muted;
    },
    output: outputOf(ctx),
    levels: () => ({ bot: Math.min(1, speaker * 5), you: muted ? 0 : Math.min(1, mic * 8) }),
    close() {
      closed = true;
      document.removeEventListener("visibilitychange", resume);
      stop();
      ctx.close().catch(() => {});
    },
  };
}
