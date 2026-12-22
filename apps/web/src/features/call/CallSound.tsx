import type { AvatarFace } from "@chitti/core/avatar.logic";
import type { Bot } from "@chitti/core/protocol";
import { type RefObject, useEffect, useRef } from "react";
import { Avatar } from "../../ui/Avatar";
import type { CallLevels } from "./callAudio";
import { calls } from "./callSession";
import { useCallSession } from "./useCall";

const STEP_MS = 55;
const BARS = 24;
const QUIET = 0.1;

function useLevels(
  ref: RefObject<HTMLElement | null>,
  active: boolean,
  draw: (el: HTMLElement, levels: CallLevels, now: number) => void,
) {
  const latest = useRef(draw);
  latest.current = draw;
  useEffect(() => {
    if (!active) return;
    let frame = 0;
    const tick = (now: number) => {
      if (ref.current) latest.current(ref.current, calls.levels(), now);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [ref, active]);
}

export function CallFace({ bot, resting, active }: { bot: Bot; resting: AvatarFace; active: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const { phase, voice } = useCallSession();
  const live = active && phase === "live";
  useLevels(ref, live, (el, { bot: level }) => el.style.setProperty("--level", level.toFixed(3)));
  const talking = voice === "thinking" ? "thinking" : voice === "speaking" ? "speaking" : "listening";
  const face = live ? talking : active && phase === "error" ? "error" : resting;
  return (
    <span className="callface">
      <span ref={ref}>
        <Avatar bot={bot} face={face} size={44} voice={live ? () => calls.levels().bot : undefined} />
      </span>
    </span>
  );
}

export function CallWave() {
  const ref = useRef<HTMLSpanElement>(null);
  const { voice } = useCallSession();
  const heard = useRef({ at: 0, bot: Array<number>(BARS).fill(0), you: Array<number>(BARS).fill(0) });
  useLevels(ref, true, (el, levels, now) => {
    const past = heard.current;
    if (now - past.at < STEP_MS) return;
    past.at = now;
    past.bot = [levels.bot, ...past.bot].slice(0, BARS);
    past.you = [levels.you, ...past.you].slice(0, BARS);
    for (const [i, bar] of [...el.children].entries()) {
      const age = Math.round(Math.abs(i - (BARS - 1) / 2));
      const [bot, you] = [past.bot[age]!, past.you[age]!];
      const taper = 0.25 + 0.75 * Math.sin((Math.PI * (i + 0.5)) / BARS);
      (bar as HTMLElement).style.scale = `1 ${(QUIET + Math.max(bot, you) * taper * (1 - QUIET)).toFixed(3)}`;
      bar.className = you > bot ? "you" : "";
    }
  });
  return (
    <span className={`callwave ${voice}`} ref={ref} aria-hidden="true">
      {Array.from({ length: BARS }, (_, i) => (
        <i key={i} style={{ ["--i" as string]: i }} />
      ))}
    </span>
  );
}
