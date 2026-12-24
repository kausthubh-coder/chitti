import { clock } from "@chitti/core/call.logic";
import { NO_LEVELS, withLevel } from "@chitti/core/recording.logic";
import { noteBars } from "@chitti/core/voiceNote.logic";
import { ArrowUp, Pause, Play, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { startTake, type Take } from "./voiceTake";
import "./voiceRecorder.css";

export function VoiceRecorder({
  busy,
  onSend,
  onClose,
  onFail,
}: {
  busy: boolean;
  onSend: (file: File) => void;
  onClose: () => void;
  onFail: (why: string) => void;
}) {
  const [levels, setLevels] = useState(NO_LEVELS);
  const [ms, setMs] = useState(0);
  const [ready, setReady] = useState(false);
  const [take, setTake] = useState<Take | null>(null);
  const [finished, setFinished] = useState(false);
  const recording = useRef<Awaited<ReturnType<typeof startTake>> | null>(null);
  const fail = useRef(onFail);
  fail.current = onFail;

  useEffect(() => {
    const closing = new AbortController();
    startTake((level, length) => {
      setLevels((before) => withLevel(before, level));
      setMs(length);
    }, closing.signal).then(
      (started) => {
        if (closing.signal.aborted) return;
        recording.current = started;
        setReady(true);
      },
      (error: unknown) => {
        if (closing.signal.aborted) return;
        const blocked = error instanceof DOMException && error.name === "NotAllowedError";
        fail.current(
          blocked
            ? "Chitti can't use your microphone. Allow it in the browser's site settings."
            : "Couldn't open a microphone. Check that one is connected.",
        );
      },
    );
    return () => closing.abort();
  }, []);

  const stop = async () => setTake((await recording.current?.pause()) ?? null);
  const goOn = () => {
    recording.current?.resume();
    setTake(null);
  };
  const send = async () => {
    const whole = finished ? take : await recording.current?.finish();
    if (!whole) return;
    setFinished(true);
    setTake(whole);
    onSend(whole.file);
  };

  return (
    <>
      <button type="button" className="rb" onClick={onClose} disabled={busy} aria-label="Discard voice message">
        <X className="i" />
      </button>
      <fieldset className="vrec" aria-label="Voice message" aria-busy={busy}>
        {take ? (
          <>
            <Listen take={take} />
            {finished ? (
              <span className="vlen">{clock(take.ms)}</span>
            ) : (
              <button type="button" className="vmoretime" onClick={goOn} aria-label="Keep recording">
                + {clock(take.ms)}
              </button>
            )}
          </>
        ) : (
          <>
            <span className="vlevels" aria-hidden>
              {levels.map((level, i) => (
                <i key={i} style={{ transform: `scaleY(${0.1 + level * 0.9})` }} />
              ))}
            </span>
            <span className="vlen on">{clock(ms)}</span>
            <button type="button" className="vstop" disabled={!ready} onClick={stop} aria-label="Stop recording" />
          </>
        )}
        <button
          type="button"
          className="snd"
          disabled={!ready || busy}
          onClick={send}
          aria-label="Send voice message"
          title="Send"
        >
          <ArrowUp className="i s" strokeWidth={2.5} />
        </button>
      </fieldset>
    </>
  );
}

function Listen({ take }: { take: Take }) {
  const sound = useRef<HTMLAudioElement>(null);
  const [url, setUrl] = useState<string>();
  const [on, setOn] = useState(false);
  const [at, setAt] = useState(0);
  useEffect(() => {
    const made = URL.createObjectURL(take.file);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [take]);
  const play = () => {
    const audio = sound.current;
    if (!audio) return;
    if (audio.paused) void audio.play().catch(() => setOn(false));
    else audio.pause();
  };
  return (
    <>
      <audio
        ref={sound}
        src={url}
        onPlay={() => setOn(true)}
        onPause={() => setOn(false)}
        onEnded={() => setAt(0)}
        onTimeUpdate={(e) => setAt(e.currentTarget.currentTime)}
      >
        <track kind="captions" />
      </audio>
      <button type="button" className="vx" onClick={play} aria-label={on ? "Pause" : "Play"}>
        {on ? <Pause className="i s" /> : <Play className="i s" />}
      </button>
      <span className="vheard" aria-hidden>
        {noteBars(take.wave, (at * 1000) / take.ms).map(({ height, heard }, i) => (
          <i key={i} className={heard || !at ? "on" : undefined} style={{ height: `${height}%` }} />
        ))}
      </span>
    </>
  );
}
