import {
  LEVEL_EVERY_MS,
  levelOf,
  recordingFormat,
  recordingName,
  VOICE_BITS_PER_SECOND,
  VOICE_SAMPLE_RATE,
} from "@chitti/core/recording.logic";
import { waveOfLevels } from "@chitti/core/voiceNote.logic";

export type Take = { file: File; ms: number; wave: number[] };

export const canRecord = () =>
  typeof MediaRecorder === "function" &&
  typeof navigator.mediaDevices?.getUserMedia === "function" &&
  recordingFormat((type) => MediaRecorder.isTypeSupported(type)) !== null;

export async function startTake(onLevel: (level: number, ms: number) => void, cancelled: AbortSignal) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: 1,
      sampleRate: VOICE_SAMPLE_RATE,
    },
  });
  const format = recordingFormat((type) => MediaRecorder.isTypeSupported(type))!;
  const name = recordingName(new Date(), format.ext);
  const recorder = new MediaRecorder(stream, {
    mimeType: format.mimeType,
    audioBitsPerSecond: VOICE_BITS_PER_SECOND,
  });
  const meter = new AudioContext();
  const analyser = meter.createAnalyser();
  meter.createMediaStreamSource(stream).connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  const parts: Blob[] = [];
  const levels: number[] = [];
  let before = 0;
  let since = performance.now();
  const length = () => before + (recorder.state === "recording" ? performance.now() - since : 0);
  const listen = setInterval(() => {
    if (recorder.state !== "recording") return;
    analyser.getFloatTimeDomainData(samples);
    const loudest = samples.reduce((most, sample) => Math.max(most, Math.abs(sample)), 0);
    const level = levelOf(20 * Math.log10(loudest));
    levels.push(level);
    onLevel(level, length());
  }, LEVEL_EVERY_MS);
  const release = () => {
    clearInterval(listen);
    for (const track of stream.getTracks()) track.stop();
    void meter.close();
  };
  const take = (): Take => ({
    file: new File(parts, name, { type: format.mimeType.split(";")[0] }),
    ms: before,
    wave: waveOfLevels(levels),
  });
  recorder.ondataavailable = ({ data }) => parts.push(data);
  const cancel = () => {
    if (recorder.state === "inactive") return;
    recorder.stop();
    release();
  };
  if (cancelled.aborted) release();
  else {
    cancelled.addEventListener("abort", cancel);
    recorder.start(1000);
    since = performance.now();
  }
  return {
    pause() {
      const paused = Promise.withResolvers<Take>();
      before = length();
      recorder.pause();
      recorder.addEventListener("dataavailable", () => paused.resolve(take()), { once: true });
      recorder.requestData();
      return paused.promise;
    },
    resume() {
      recorder.resume();
      since = performance.now();
    },
    finish() {
      const finished = Promise.withResolvers<Take>();
      before = length();
      recorder.addEventListener("stop", () => finished.resolve(take()), { once: true });
      recorder.stop();
      release();
      return finished.promise;
    },
  };
}
