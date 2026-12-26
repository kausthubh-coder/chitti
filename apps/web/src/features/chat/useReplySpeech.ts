import type { Talk } from "@chitti/core/chat.logic";
import { plainMarkdown } from "@chitti/core/markdown.logic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { speechClips } from "./reply.logic";

export function useReplySpeech(inCall: boolean) {
  const [playing, setPlaying] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const active = useRef<SpeechSynthesisUtterance | null>(null);
  const available =
    typeof globalThis.speechSynthesis !== "undefined" && typeof SpeechSynthesisUtterance !== "undefined";

  const stop = useCallback(() => {
    const wasPlaying = active.current;
    active.current = null;
    if (wasPlaying) speechSynthesis.cancel();
    setPlaying(null);
  }, []);

  useEffect(() => {
    if (!available) return;
    speechSynthesis.getVoices();
    return stop;
  }, [available, stop]);
  useEffect(() => {
    if (inCall) stop();
  }, [inCall, stop]);

  const read = useRef<(item: Talk) => void>(() => {});
  read.current = (item) => {
    stop();
    setFailed(null);
    if (item.id === playing || inCall || item.kind !== "bot" || item.privateToChat || !available) return;
    const clips = speechClips(plainMarkdown(item.text));
    const voices = speechSynthesis.getVoices().filter((v) => v.localService);
    const language = navigator.language.split("-")[0];
    const voice =
      voices.find((v) => v.default) ??
      voices.find((v) => v.lang === navigator.language) ??
      voices.find((v) => v.lang.split(/[-_]/)[0] === language) ??
      voices[0];
    if (!voice || !clips.length) {
      setFailed(item.id);
      return;
    }
    const next = (i: number) => {
      const text = clips[i];
      if (!text) {
        active.current = null;
        setPlaying(null);
        return;
      }
      const current = new SpeechSynthesisUtterance(text);
      current.voice = voice;
      current.lang = voice.lang;
      current.onend = () => {
        if (active.current === current) next(i + 1);
      };
      const fail = () => {
        if (active.current !== current) return;
        active.current = null;
        setPlaying(null);
        setFailed(item.id);
      };
      current.onerror = fail;
      active.current = current;
      try {
        speechSynthesis.speak(current);
      } catch {
        fail();
      }
    };
    setPlaying(item.id);
    next(0);
  };
  const toggle = useCallback((item: Talk) => read.current(item), []);
  const offered = available && !inCall;
  return useMemo(() => ({ available: offered, playing, failed, toggle }), [offered, playing, failed, toggle]);
}
export type ReplySpeech = ReturnType<typeof useReplySpeech>;
