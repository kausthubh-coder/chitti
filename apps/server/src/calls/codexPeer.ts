import wrtc from "@roamhq/wrtc";
import { double, fromBytes, halve, LOUD, loudness, pcmMs, toBytes } from "./pcm.logic.ts";

export type ToPeer = { type: "answer"; sdp: string } | { type: "mic"; pcm: Uint8Array };
export type FromPeer =
  | { type: "offer"; sdp: string }
  | { type: "connected" }
  | { type: "audio"; pcm: Uint8Array }
  | { type: "lost" };

const TICK_MS = 10;
const TICK = 480;
const BEHIND_MS = 200;
const TAIL_MS = 300;

type RTCAudioData = { samples: Int16Array; sampleRate: number; channelCount?: number };

const tell = (message: FromPeer) => process.send?.(message);

const { RTCPeerConnection, nonstandard } = wrtc;
const peer = new RTCPeerConnection();
const source = new nonstandard.RTCAudioSource();
peer.addTrack(source.createTrack());
peer.createDataChannel("oai-events");

const mic: Int16Array[] = [];
let last = 0;
let fed = 0;
let startedAt = 0;

function nextMic(): Int16Array {
  let behind = pcmMs(mic.reduce((sum, chunk) => sum + chunk.length, 0));
  while (behind > BEHIND_MS && mic[0] && loudness(mic[0]) < LOUD) behind -= pcmMs(mic.shift()!.length);
  const frame = new Int16Array(TICK / 2);
  let filled = 0;
  while (filled < frame.length && mic[0]) {
    const chunk = mic[0].subarray(0, frame.length - filled);
    frame.set(chunk, filled);
    filled += chunk.length;
    if (chunk.length === mic[0].length) mic.shift();
    else mic[0] = mic[0].subarray(chunk.length);
  }
  const out = double(frame, last);
  last = frame.at(-1)!;
  return out;
}

function feed() {
  const due = Math.floor((performance.now() - startedAt) / TICK_MS);
  if (due - fed > 50) fed = due - 1;
  for (; fed < due; fed++)
    source.onData({
      samples: nextMic(),
      sampleRate: 48_000,
      bitsPerSample: 16,
      channelCount: 1,
      numberOfFrames: TICK,
    });
}

let sink: InstanceType<typeof nonstandard.RTCAudioSink> | null = null;
let quietMs = TAIL_MS;

peer.ontrack = ({ track }) => {
  sink = new nonstandard.RTCAudioSink(track);
  sink.ondata = ({ samples, sampleRate, channelCount }: RTCAudioData) => {
    if (sampleRate !== 48_000 || channelCount !== 1) return;
    const pcm = halve(samples);
    quietMs = loudness(pcm) < LOUD / 4 ? quietMs + pcmMs(pcm.length) : 0;
    if (quietMs < TAIL_MS) tell({ type: "audio", pcm: toBytes(pcm) });
  };
};

peer.onconnectionstatechange = () => {
  if (peer.connectionState === "connected") {
    startedAt = performance.now();
    setInterval(feed, TICK_MS);
    tell({ type: "connected" });
  }
  if (["failed", "closed", "disconnected"].includes(peer.connectionState)) tell({ type: "lost" });
};

process.on("message", async (message: ToPeer) => {
  if (message.type === "mic") mic.push(fromBytes(message.pcm));
  else await peer.setRemoteDescription({ type: "answer", sdp: message.sdp });
});
process.on("disconnect", () => process.exit(0));

await peer.setLocalDescription(await peer.createOffer());
if (peer.iceGatheringState !== "complete")
  await new Promise<void>((done) => {
    peer.onicegatheringstatechange = () => peer.iceGatheringState === "complete" && done();
  });
tell({ type: "offer", sdp: peer.localDescription!.sdp });
