import { clock } from "@chitti/core/call.logic";
import type { Talk } from "@chitti/core/chat.logic";
import { fileUrl } from "@chitti/core/files.logic";
import type { VoiceNote as Note } from "@chitti/core/protocol";
import { nextSpeed, noteBars, noteSeconds, onThisDevice } from "@chitti/core/voiceNote.logic";
import { Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useChitti } from "../../lib/store";
import { onCall, useCallSession } from "../call/useCall";
import "./voiceNote.css";

const captions = (words: string) =>
  `data:text/vtt,${encodeURIComponent(`WEBVTT\n\n00:00.000 --> 59:59.000\n${words}`)}`;

const LONG_WORDS = 160;

let playing: HTMLAudioElement | null = null;

export function VoiceNote({ item, note }: { item: Talk; note: Note }) {
  const sound = useRef<HTMLAudioElement>(null);
  const [on, setOn] = useState(false);
  const [at, setAt] = useState(0);
  const [failed, setFailed] = useState(false);
  const [words, setWords] = useState(false);
  const [speed, setSpeed] = useState(1);
  const inCall = onCall(useCallSession());
  const color = useChitti().state.bots[item.botId]?.bot.color;
  const length = note.ms / 1000;
  const mine = item.kind === "user";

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
    audio.defaultPlaybackRate = speed;
    audio.playbackRate = speed;
    setFailed(false);
    await audio.play().catch((error: unknown) => {
      if (!(error instanceof DOMException && error.name === "AbortError")) setFailed(true);
    });
  };
  const faster = () => {
    const next = nextSpeed(speed);
    if (sound.current) sound.current.playbackRate = next;
    setSpeed(next);
  };
  const scrub = (to: number) => {
    if (sound.current) sound.current.currentTime = to;
    setAt(to);
  };

  return (
    <div className={mine ? "vnote mine" : "vnote"} style={{ ["--c" as string]: `var(--${color})` }}>
      <audio
        ref={sound}
        src={onThisDevice(note) ? note.path : fileUrl(item.botId, note.path)}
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
        <button type="button" className="vspeed" onClick={faster} aria-label={`Speed ${speed} times`}>
          {speed}×
        </button>
        <span className="vtime">{clock(noteSeconds(note.ms, at) * 1000)}</span>
      </div>
      {failed ? (
        <p className="vwords" role="alert">
          This {mine ? "voice message" : "voice note"} didn't play.{item.text ? " Its words are below." : ""}
        </p>
      ) : null}
      {mine && !item.text && !onThisDevice(note) ? <p className="vwords">The words couldn't be written out.</p> : null}
      {item.text && (mine || words || failed) ? (
        <p className={mine && !words ? "vwords few" : "vwords"}>{item.text}</p>
      ) : null}
      {mine ? (
        item.text.length > LONG_WORDS ? (
          <button type="button" className="vmore" aria-expanded={words} onClick={() => setWords(!words)}>
            {words ? "Show less" : "Show all"}
          </button>
        ) : null
      ) : failed ? null : (
        <button type="button" className="vmore" aria-expanded={words} onClick={() => setWords(!words)}>
          {words ? "Hide the words" : "Show the words"}
        </button>
      )}
    </div>
  );
}
