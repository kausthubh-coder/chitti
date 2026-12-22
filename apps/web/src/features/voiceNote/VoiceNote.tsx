import { clock } from "@chitti/core/call.logic";
import { fileUrl } from "@chitti/core/files.logic";
import type { ChatItemOf, VoiceNote as Note } from "@chitti/core/protocol";
import { noteBars, noteSeconds } from "@chitti/core/voiceNote.logic";
import { Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useChitti } from "../../lib/store";
import { onCall, useCallSession } from "../call/useCall";
import "./voiceNote.css";

const captions = (words: string) =>
  `data:text/vtt,${encodeURIComponent(`WEBVTT\n\n00:00.000 --> 59:59.000\n${words}`)}`;

let playing: HTMLAudioElement | null = null;

export function VoiceNote({ item, note }: { item: ChatItemOf<"bot">; note: Note }) {
  const sound = useRef<HTMLAudioElement>(null);
  const [on, setOn] = useState(false);
  const [at, setAt] = useState(0);
  const [failed, setFailed] = useState(false);
  const [words, setWords] = useState(false);
  const inCall = onCall(useCallSession());
  const color = useChitti().state.bots[item.botId]?.bot.color;
  const length = note.ms / 1000;

  useEffect(() => {
    if (inCall) sound.current?.pause();
  }, [inCall]);
  useEffect(() => {
    if (!on) return;
    let frame = requestAnimationFrame(function follow() {
      if (sound.current) setAt(sound.current.currentTime);
      frame = requestAnimationFrame(follow);
    });
    return () => cancelAnimationFrame(frame);
  }, [on]);

  const toggle = async () => {
    const audio = sound.current;
    if (!audio) return;
    if (!audio.paused) return audio.pause();
    if (playing !== audio) playing?.pause();
    playing = audio;
    setFailed(false);
    await audio.play().catch((error: unknown) => {
      if (!(error instanceof DOMException && error.name === "AbortError")) setFailed(true);
    });
  };
  const scrub = (to: number) => {
    if (sound.current) sound.current.currentTime = to;
    setAt(to);
  };

  return (
    <div className="vnote" style={{ ["--c" as string]: `var(--${color})` }}>
      <audio
        ref={sound}
        src={fileUrl(item.botId, note.path)}
        preload="none"
        onPlay={() => setOn(true)}
        onPause={() => setOn(false)}
        onEnded={() => scrub(0)}
      >
        <track kind="captions" srcLang="en" src={captions(item.text)} />
      </audio>
      <div className="vplay">
        <button
          type="button"
          className="vbtn"
          onClick={toggle}
          disabled={inCall}
          aria-label={on ? "Pause voice note" : "Play voice note"}
        >
          {on ? <Pause className="i s" /> : <Play className="i s" />}
        </button>
        <div className="vwave">
          {noteBars(note.wave, at / length).map(({ height, heard }, i) => (
            <i key={i} className={heard ? "on" : undefined} style={{ height: `${height}%` }} />
          ))}
          <input
            type="range"
            min={0}
            max={length}
            step={0.1}
            value={at}
            onChange={(e) => scrub(Number(e.target.value))}
            aria-label="Position in the voice note"
            aria-valuetext={`${clock(at * 1000)} of ${clock(note.ms)}`}
          />
        </div>
        <span className="vtime">{clock(noteSeconds(note.ms, at) * 1000)}</span>
      </div>
      {failed ? (
        <p className="vwords" role="alert">
          This voice note didn't play. Its words are below.
        </p>
      ) : null}
      {words || failed ? <p className="vwords">{item.text}</p> : null}
      {failed ? null : (
        <button type="button" className="vmore" aria-expanded={words} onClick={() => setWords(!words)}>
          {words ? "Hide the words" : "Show the words"}
        </button>
      )}
    </div>
  );
}
