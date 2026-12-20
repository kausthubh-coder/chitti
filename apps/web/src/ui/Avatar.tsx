import {
  AVATAR_INK,
  AVATAR_WHITE,
  type AvatarArrival,
  type AvatarFace,
  avatarArrival,
  avatarLoop,
  blinks,
  blobPath,
  CALL_ARCS,
  FULL_DETAIL_MIN,
  faceGeometry,
  type Paint,
  SATELLITE,
  type Shape,
  SNOOZE_PATH,
  shownFace,
  showsDot,
  VOICE_HAPPY,
  VOICE_MOUTH,
} from "@chitti/core/avatar.logic";
import type { Bot } from "@chitti/core/protocol";
import { createContext, type ReactNode, type RefObject, useContext, useEffect, useRef, useState } from "react";

export const AvatarOnline = createContext(true);

const PAINT: Record<Paint, string> = { white: AVATAR_WHITE, ink: AVATAR_INK, body: "var(--c)" };

function draw(shape: Shape, key: number) {
  if (shape.el === "circle")
    return <circle key={key} cx={shape.cx} cy={shape.cy} r={shape.r} fill={PAINT[shape.fill]} />;
  if (shape.el === "ellipse")
    return <ellipse key={key} cx={shape.cx} cy={shape.cy} rx={shape.rx} ry={shape.ry} fill={PAINT[shape.fill]} />;
  if (shape.el === "fill") return <path key={key} d={shape.d} fill={PAINT[shape.fill]} />;
  return (
    <path
      key={key}
      d={shape.d}
      stroke={PAINT[shape.stroke]}
      strokeWidth={shape.width}
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  );
}

const watched = new Set<HTMLElement>();
const onScreen = new WeakSet<HTMLElement>();
let viewport: IntersectionObserver | null = null;
let blinkTimer = 0;

function blinkSomeone() {
  if (document.hidden || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const pool = [...watched].filter((el) => onScreen.has(el) && el.dataset.blinks === "1");
  const pick = pool[Math.floor(Math.random() * pool.length)];
  if (!pick) return;
  pick.classList.add("blink");
  setTimeout(() => pick.classList.remove("blink"), 150);
}

function watch(el: HTMLElement) {
  viewport ??= new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const target = entry.target as HTMLElement;
      if (entry.isIntersecting) onScreen.add(target);
      else onScreen.delete(target);
      target.toggleAttribute("data-off", !entry.isIntersecting);
    }
  });
  watched.add(el);
  viewport.observe(el);
  if (!blinkTimer) blinkTimer = window.setInterval(blinkSomeone, 2300);
  return () => {
    watched.delete(el);
    onScreen.delete(el);
    viewport?.unobserve(el);
    if (!watched.size) {
      clearInterval(blinkTimer);
      blinkTimer = 0;
    }
  };
}

function useMotion(ref: RefObject<HTMLElement | null>, active: boolean) {
  useEffect(() => {
    const el = ref.current;
    if (!el || !active) return;
    return watch(el);
  }, [ref, active]);
}

function useArrival(face: AvatarFace) {
  const last = useRef(face);
  const [arrival, setArrival] = useState<AvatarArrival | null>(null);
  useEffect(() => {
    if (last.current === face) return;
    last.current = face;
    setArrival(avatarArrival(face));
    const done = setTimeout(() => setArrival(null), 600);
    return () => clearTimeout(done);
  }, [face]);
  return arrival;
}

export function BlobFace({
  blob,
  color,
  face,
  size,
  voice = false,
  children,
}: {
  blob: number;
  color: string;
  face: AvatarFace;
  size: number;
  voice?: boolean;
  children?: ReactNode;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const arrival = useArrival(face);
  const full = size >= FULL_DETAIL_MIN;
  const loop = avatarLoop(face, size);
  const canBlink = full && blinks(face);
  useMotion(ref, canBlink || loop !== null);
  const geo = faceGeometry(face);
  const unit = 24 / size;
  return (
    <span
      ref={ref}
      className={`av blob${arrival ? ` arrive-${arrival}` : ""}`}
      data-face={face}
      data-loop={loop ?? undefined}
      data-voice={voice ? "" : undefined}
      data-blinks={canBlink ? "1" : undefined}
      style={{ width: size, height: size, ["--c" as string]: `var(--${color})` }}
      aria-hidden="true"
    >
      <svg viewBox="0 0 24 24">
        <g className="body">
          <path d={blobPath(blob)} fill="var(--c)" />
          {geo.whites.length ? (
            <g className="eyes">
              {geo.whites.map(draw)}
              <g className="pp">{geo.pupils.map(draw)}</g>
              {geo.over.map(draw)}
            </g>
          ) : null}
          {geo.marks.map(draw)}
          {geo.mouth ? (
            <ellipse
              className="mouth"
              cx={geo.mouth.cx}
              cy={geo.mouth.cy}
              rx={geo.mouth.rx}
              ry={geo.mouth.ry}
              fill={AVATAR_INK}
            />
          ) : null}
          {voice ? (
            <>
              <g className="voice-happy">{draw(VOICE_HAPPY, 0)}</g>
              <ellipse
                className="mouth voice-mouth"
                cx={VOICE_MOUTH.cx}
                cy={VOICE_MOUTH.cy}
                rx={VOICE_MOUTH.rx}
                ry={VOICE_MOUTH.ry}
                fill={AVATAR_INK}
              />
            </>
          ) : null}
        </g>
        {full && face === "helpers" ? (
          <g className="sat">
            <circle
              cx={12 + SATELLITE.orbit * Math.cos(-Math.PI / 3)}
              cy={12 + SATELLITE.orbit * Math.sin(-Math.PI / 3)}
              r={SATELLITE.r}
              fill="var(--c)"
              stroke="var(--av-edge, var(--bg))"
              strokeWidth={1.6 * unit}
            />
          </g>
        ) : null}
        {full && face === "calling" ? (
          <g
            className="arcs"
            stroke="var(--need)"
            strokeWidth={Math.max(1.3, 1.7 * unit)}
            fill="none"
            strokeLinecap="round"
          >
            {CALL_ARCS.map((d) => (
              <path key={d} d={d} />
            ))}
          </g>
        ) : null}
        {full && face === "offline" ? (
          <path
            d={SNOOZE_PATH}
            stroke="var(--ink3)"
            strokeWidth={Math.max(1.1, 1.5 * unit)}
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ) : null}
      </svg>
      {children}
    </span>
  );
}

export function Avatar({
  bot,
  face,
  size = 40,
  dot = true,
  voice = false,
}: {
  bot: Bot;
  face: AvatarFace;
  size?: number;
  dot?: boolean;
  voice?: boolean;
}) {
  const shown = shownFace(face, useContext(AvatarOnline));
  return (
    <BlobFace blob={bot.blob} color={bot.color} face={shown} size={size} voice={voice && shown !== "offline"}>
      {dot && showsDot(shown) ? <i className="st need" /> : null}
    </BlobFace>
  );
}

export function followPointer(root: HTMLElement) {
  const onMove = (e: PointerEvent) => {
    for (const a of root.querySelectorAll<HTMLElement>(".av.blob[data-blinks]:not([data-loop])")) {
      const r = a.getBoundingClientRect();
      const dx = e.clientX - (r.left + r.width / 2);
      const dy = e.clientY - (r.top + r.height / 2);
      const d = Math.hypot(dx, dy) || 1;
      const m = Math.min(1.1, d / 120);
      const pp = a.querySelector<SVGGElement>(".pp");
      if (pp) pp.style.transform = `translate(${((dx / d) * m).toFixed(2)}px,${((dy / d) * m).toFixed(2)}px)`;
    }
  };
  root.addEventListener("pointermove", onMove);
  return () => root.removeEventListener("pointermove", onMove);
}
