import type { Bot } from "@chitti/core/protocol";
import { type RefObject, useEffect, useRef } from "react";
import { Avatar } from "../../ui/Avatar";
import type { CallLevels } from "./callAudio";
import { calls } from "./callSession";
import { useCallSession } from "./useCall";

const STEP_MS = 55;
const QUIET = 3;
const TALL = 27;

function useLevels(
  ref: RefObject<HTMLElement | null>,
  draw: (el: HTMLElement, levels: CallLevels, now: number) => void,
) {
  const latest = useRef(draw);
  latest.current = draw;
  useEffect(() => {
    let frame = 0;
    const tick = (now: number) => {
      if (ref.current) latest.current(ref.current, calls.levels(), now);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [ref]);
}

export function CallFace({ bot, size }: { bot: Bot; size: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const { phase, voice } = useCallSession();
  useLevels(ref, (el, { bot: level }) => el.style.setProperty("--level", level.toFixed(3)));
  const talking = voice === "thinking" ? "thinking" : voice === "speaking" ? "speaking" : "listening";
  const face = phase === "error" ? "error" : phase === "connecting" ? "resting" : talking;
  return (
    <span className="callface" ref={ref}>
      <Avatar
        bot={bot}
        face={face}
        size={size}
        dot={false}
        voice={phase === "live" ? () => calls.levels().bot : undefined}
      />
    </span>
  );
}

export function CallBars({ count }: { count: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const { voice } = useCallSession();
  const heard = useRef({ at: 0, bot: Array<number>(count).fill(0), you: Array<number>(count).fill(0) });
  useLevels(ref, (el, levels, now) => {
    const past = heard.current;
    if (now - past.at < STEP_MS) return;
    past.at = now;
    past.bot = [levels.bot, ...past.bot].slice(0, count);
    past.you = [levels.you, ...past.you].slice(0, count);
    for (const [i, bar] of [...el.children].entries()) {
      const bot = past.bot[i]!;
      const you = past.you[count - 1 - i]!;
      const taper = 0.45 + 0.55 * Math.sin((Math.PI * (i + 0.5)) / count);
      (bar as HTMLElement).style.height = `${(QUIET + Math.max(bot, you) * taper * TALL).toFixed(1)}px`;
      bar.className = you > bot ? "you" : "";
    }
  });
  return (
    <span className={`callbars ${voice}`} ref={ref} aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <i key={i} style={{ ["--i" as string]: i }} />
      ))}
    </span>
  );
}
