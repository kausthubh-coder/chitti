import { clock } from "@chitti/core/call.logic";
import {
  LEVEL_EVERY_MS,
  levelOf,
  NO_LEVELS,
  recordingFormat,
  recordingName,
  VOICE_BITS_PER_SECOND,
  VOICE_SAMPLE_RATE,
  withLevel,
} from "@chitti/core/recording.logic";
import { Check, Pause, Play, RotateCcw, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import "./voiceRecorder.css";

type Take = { file: File; url: string; ms: number };

export const canRecord = () =>
  typeof MediaRecorder === "function" &&
  typeof navigator.mediaDevices?.getUserMedia === "function" &&
  recordingFormat((type) => MediaRecorder.isTypeSupported(type)) !== null;

function record(on: { started: () => void; level: (level: number) => void; done: (take: Take) => void }) {
  const cancelled = new AbortController();
  let stop = () => {};
  const ready = (async () => {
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
    const recorder = new MediaRecorder(stream, {
      mimeType: format.mimeType,
      audioBitsPerSecond: VOICE_BITS_PER_SECOND,
    });
    const meter = new AudioContext();
    const analyser = meter.createAnalyser();
    meter.createMediaStreamSource(stream).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    const parts: Blob[] = [];
    let since = 0;
    const listen = setInterval(() => {
      analyser.getFloatTimeDomainData(samples);
      const loudest = samples.reduce((most, sample) => Math.max(most, Math.abs(sample)), 0);
      on.level(levelOf(20 * Math.log10(loudest)));
    }, LEVEL_EVERY_MS);
    const release = () => {
      clearInterval(listen);
      for (const track of stream.getTracks()) track.stop();
      void meter.close();
    };
    recorder.ondataavailable = ({ data }) => parts.push(data);
    recorder.onstop = () => {
      release();
      if (cancelled.signal.aborted) return;
      const file = new File(parts, recordingName(new Date(), format.ext), { type: format.mimeType.split(";")[0] });
      on.done({ file, url: URL.createObjectURL(file), ms: performance.now() - since });
    };
    stop = () => {
      if (recorder.state !== "inactive") recorder.stop();
    };
    if (cancelled.signal.aborted) return release();
    cancelled.signal.addEventListener("abort", stop);
    recorder.start(1000);
    since = performance.now();
    on.started();
  })();
  return { ready, stop: () => stop(), cancel: () => cancelled.abort() };
}

type Outcome = { onAdd: (file: File) => void; onClose: () => void; onFail: (why: string) => void };

export function VoiceRecorder(outcome: Outcome) {
  const [round, setRound] = useState(0);
  return <OneTake key={round} {...outcome} onAgain={() => setRound(round + 1)} />;
}

function OneTake({ onAdd, onClose, onFail, onAgain }: Outcome & { onAgain: () => void }) {
  const [since, setSince] = useState<number | null>(null);
  const [levels, setLevels] = useState(NO_LEVELS);
  const [take, setTake] = useState<Take | null>(null);
  const [on, setOn] = useState(false);
  const [at, setAt] = useState(0);
  const session = useRef<ReturnType<typeof record> | null>(null);
  const sound = useRef<HTMLAudioElement>(null);
  const fail = useRef(onFail);
  fail.current = onFail;

  useEffect(() => {
    let mine = true;
    let made: Take | null = null;
    const recording = record({
      started: () => mine && setSince(Date.now()),
      level: (level) => mine && setLevels((before) => withLevel(before, level)),
      done: (next) => {
        made = next;
        setTake(next);
      },
    });
    session.current = recording;
    recording.ready.catch((error: unknown) => {
      if (!mine) return;
      const blocked = error instanceof DOMException && error.name === "NotAllowedError";
      fail.current(
        blocked
          ? "Chitti can't use your microphone. Allow it in the browser's site settings."
          : "Couldn't open a microphone. Check that one is connected.",
      );
    });
    return () => {
      mine = false;
      recording.cancel();
      if (made) URL.revokeObjectURL(made.url);
    };
  }, []);

  const play = () => {
    const audio = sound.current;
    if (!audio) return;
    if (audio.paused) void audio.play().catch(() => setOn(false));
    else audio.pause();
  };

  return (
    <fieldset className="vrec" aria-label="Voice recording">
      <button type="button" className="vx" onClick={onClose} aria-label="Discard recording">
        <X className="i s" />
      </button>
      {take ? (
        <>
          <audio
            ref={sound}
            src={take.url}
            onPlay={() => setOn(true)}
            onPause={() => setOn(false)}
            onEnded={() => setAt(0)}
            onTimeUpdate={(e) => setAt(e.currentTarget.currentTime)}
          >
            <track kind="captions" />
          </audio>
          <button type="button" className="vx" onClick={play} aria-label={on ? "Pause recording" : "Play recording"}>
            {on ? <Pause className="i s" /> : <Play className="i s" />}
          </button>
          <span className="vbar" aria-hidden>
            <i style={{ transform: `scaleX(${Math.min(1, (at * 1000) / take.ms)})` }} />
          </span>
          <span className="vtime">{clock(at ? at * 1000 : take.ms)}</span>
          <button type="button" className="vx" onClick={onAgain} aria-label="Record again" title="Record again">
            <RotateCcw className="i s" />
          </button>
          <button type="button" className="vdone" onClick={() => onAdd(take.file)} aria-label="Add recording">
            <Check className="i s" strokeWidth={2.5} />
          </button>
        </>
      ) : (
        <>
          <span className="vlevels" aria-hidden>
            {levels.map((level, i) => (
              <i key={i} style={{ transform: `scaleY(${0.1 + level * 0.9})` }} />
            ))}
          </span>
          <Elapsed since={since} />
          <button
            type="button"
            className="vstop"
            disabled={since === null}
            onClick={() => session.current?.stop()}
            aria-label="Stop recording"
          />
        </>
      )}
    </fieldset>
  );
}

function Elapsed({ since }: { since: number | null }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);
  return <span className="vtime">{clock(since === null ? 0 : now - since)}</span>;
}
