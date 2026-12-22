import type { Heard } from "./floor.logic.ts";
import { LOUD, loudness, pcmMs, samplesIn } from "./pcm.logic.ts";

const FRAME = samplesIn(20);
const LEAD_MS = 200;
export const QUIET_MS = 400;

export type Outlet = ReturnType<typeof createOutlet>;

export function createOutlet(deps: {
  send: (pcm: Int16Array, position: number) => void;
  sounded: () => void;
  quieted: (end: number | null) => void;
  now?: () => number;
}) {
  const now = deps.now ?? Date.now;
  let queue: Int16Array[] = [];
  let head = 0;
  let sent = 0;
  let speech = { from: 0, samples: 0 };
  let clockAt = 0;
  let clockFrom = 0;
  let lastLoud: { at: number; end: number } | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;

  function take(): Int16Array | null {
    if (queue.length === 0) return null;
    const frame = new Int16Array(FRAME);
    let filled = 0;
    while (filled < FRAME && queue.length) {
      const chunk = queue[0]!.subarray(head, head + FRAME - filled);
      frame.set(chunk, filled);
      filled += chunk.length;
      head += chunk.length;
      if (head < queue[0]!.length) continue;
      queue.shift();
      head = 0;
    }
    return frame.subarray(0, filled);
  }

  function pump() {
    const at = now();
    const played = clockFrom + (at - clockAt);
    if (pcmMs(sent) < played) {
      clockAt = at;
      clockFrom = pcmMs(sent);
    }
    while (pcmMs(sent) - (clockFrom + (at - clockAt)) < LEAD_MS) {
      const frame = take();
      if (!frame) break;
      sent += frame.length;
      deps.send(frame, Math.round(pcmMs(sent)));
      if (loudness(frame) < LOUD) continue;
      const first = !lastLoud;
      lastLoud = { at, end: Math.round(pcmMs(sent)) };
      if (first) deps.sounded();
    }
    if (queue.length) return;
    if (lastLoud) {
      if (at - lastLoud.at < QUIET_MS) return;
      const { end } = lastLoud;
      lastLoud = null;
      deps.quieted(end);
    }
    stop();
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  return {
    push(pcm: Int16Array) {
      if (pcm.length === 0) return;
      if (!lastLoud && queue.length === 0) speech = { from: sent, samples: 0 };
      speech.samples += pcm.length;
      queue.push(pcm);
      pump();
      timer ??= setInterval(pump, 20);
    },
    flush(): Heard {
      const unplayed = lastLoud ? Math.max(0, pcmMs(sent) - (clockFrom + now() - clockAt)) : 0;
      const heard = { ms: Math.max(0, pcmMs(sent - speech.from) - unplayed), ofMs: pcmMs(speech.samples) };
      queue = [];
      head = 0;
      clockAt = 0;
      clockFrom = pcmMs(sent);
      const spoke = lastLoud !== null;
      lastLoud = null;
      stop();
      if (spoke) deps.quieted(null);
      return heard;
    },
    speaking: () => lastLoud !== null || queue.length > 0,
    stop() {
      queue = [];
      stop();
    },
  };
}
