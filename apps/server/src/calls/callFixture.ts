import { CALL_POSITION_BYTES, CallEvent, type CallSignal } from "@chitti/core/protocol";
import { tone } from "./fakeVoice.ts";
import { fromBytes, samplesIn, toBytes } from "./pcm.logic.ts";

export async function phoneOn(port: number, callId: unknown, plays = true) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/api/calls/${callId}/audio`);
  ws.binaryType = "arraybuffer";
  const events: CallEvent[] = [];
  let audio = 0;
  let position = 0;
  const signal = (value: CallSignal) => ws.send(JSON.stringify(value));
  ws.onmessage = ({ data }) => {
    if (typeof data === "string") {
      events.push(CallEvent.parse(JSON.parse(data)));
      return;
    }
    position = new DataView(data).getUint32(0, true);
    audio += fromBytes(new Uint8Array(data, CALL_POSITION_BYTES)).length;
    if (plays) signal({ type: "played", ms: position });
  };
  await new Promise((open, reject) => {
    ws.onopen = open;
    ws.onerror = reject;
  });
  const closed = new Promise<void>((done) => {
    ws.onclose = () => done();
  });
  return {
    events,
    signal,
    closed,
    get audio() {
      return audio;
    },
    get position() {
      return position;
    },
    talk: (ms = 60) => ws.send(toBytes(tone(ms))),
    noise: (level: number, ms = 60) => ws.send(toBytes(tone(ms, level))),
    quiet: (ms = 60) => ws.send(toBytes(new Int16Array(samplesIn(ms)))),
    running: () => {
      const last = events.findLast((e) => e.type === "running");
      return last?.type === "running" ? last.running : null;
    },
    state: () => {
      const last = events.findLast((e) => e.type === "state");
      return last?.type === "state" ? last.state : null;
    },
    leave: () => ws.close(),
  };
}
