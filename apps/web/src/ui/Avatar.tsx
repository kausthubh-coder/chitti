import { type Accessory, type AccessoryMark, accessoryMarks } from "@chitti/core/accessories.logic";
import { AVATAR_INK, AVATAR_WHITE, type AvatarFace, blobPath, shownFace, showsDot } from "@chitti/core/avatar.logic";
import { SMALL_FACE } from "@chitti/core/faceDraw.logic";
import { poseOf } from "@chitti/core/facePoses";
import type { Bot } from "@chitti/core/protocol";
import { createContext, type PointerEvent, type ReactNode, useContext, useLayoutEffect, useRef, useState } from "react";
import { faceAttributes, LiveFace, wornPlace } from "./liveFace";

export const AvatarOnline = createContext(true);

const DRAG_FROM = 6;
const PAINT = { ink: AVATAR_INK, white: AVATAR_WHITE };
const paint = (name: AccessoryMark["fill"]) =>
  name === undefined ? "none" : name === "ink" || name === "white" ? PAINT[name] : `var(--${name})`;

function usePlay(live: { current: LiveFace | null }) {
  const held = useRef<{ x: number; y: number; at: number; vx: number; vy: number; dragged: boolean } | null>(null);
  const end = ({ currentTarget }: PointerEvent<HTMLElement>) => {
    const last = held.current;
    held.current = null;
    if (!last) return;
    currentTarget.style.transition = "translate 0.5s cubic-bezier(0.3, 1.35, 0.5, 1)";
    currentTarget.style.translate = "0 0";
    live.current?.play((player) => (last.dragged ? player.drop() : player.poke()));
  };
  return {
    "data-playful": "",
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      event.currentTarget.setPointerCapture(event.pointerId);
      event.currentTarget.style.transition = "none";
      held.current = { x: event.clientX, y: event.clientY, at: event.timeStamp, vx: 0, vy: 0, dragged: false };
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const now = held.current;
      if (!now) return;
      const x = event.clientX - now.x;
      const y = event.clientY - now.y;
      if (!now.dragged && Math.hypot(x, y) < DRAG_FROM) return;
      now.dragged = true;
      const ms = Math.max(1, event.timeStamp - now.at);
      now.at = event.timeStamp;
      now.vx += ((event.movementX / ms) * 1000 - now.vx) * 0.35;
      now.vy += ((event.movementY / ms) * 1000 - now.vy) * 0.35;
      event.currentTarget.style.translate = `${x}px ${y}px`;
      live.current?.play((player) => player.drag(now.vx, now.vy));
    },
    onPointerUp: end,
    onPointerCancel: end,
  };
}

export function BlobFace({
  blob,
  color,
  face,
  size,
  voice,
  playful = false,
  accessory,
  children,
}: {
  blob: number;
  color: string;
  accessory?: Accessory | null;
  face: AvatarFace;
  size: number;
  voice?: () => number;
  playful?: boolean;
  children?: ReactNode;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const live = useRef<LiveFace | null>(null);
  const [first] = useState(() => ({
    face,
    drawing: faceAttributes(poseOf(face), size < SMALL_FACE),
  }));
  const latest = useRef({ face, voice });
  latest.current = { face, voice };
  const speaks = voice !== undefined;
  const worn = accessory ?? undefined;
  useLayoutEffect(() => {
    if (!svg.current) return;
    const made = new LiveFace(
      svg.current,
      latest.current.face,
      size,
      speaks ? () => latest.current.voice?.() ?? 0 : undefined,
      worn,
    );
    live.current = made;
    return () => made.remove();
  }, [size, speaks, worn]);
  useLayoutEffect(() => live.current?.show(face), [face]);
  const play = usePlay(live);
  const { drawing } = first;
  return (
    <span
      className="av"
      data-face={face}
      style={{ width: size, height: size, ["--c" as string]: `var(--${color})` }}
      aria-hidden="true"
      onPointerEnter={(event) => {
        const box = event.currentTarget.getBoundingClientRect();
        const x = event.clientX - box.left - box.width / 2;
        const y = event.clientY - box.top - box.height / 2;
        live.current?.play((player) => player.look(x, y));
      }}
      {...(playful ? play : {})}
    >
      <svg ref={svg} viewBox="0 0 24 24">
        <g transform={drawing.place}>
          <path d={blobPath(blob)} fill="var(--c)" />
          <path d={drawing.whites} fill={AVATAR_WHITE} />
          <path d={drawing.pupils} fill={AVATAR_INK} />
          <path d={drawing.lids} fill="var(--c)" />
          <path d={drawing.smile} fill="none" stroke={AVATAR_INK} strokeWidth={1.6} strokeLinecap="round" />
          <path
            d={drawing.brows}
            opacity={drawing.browsOn}
            fill="none"
            stroke={AVATAR_INK}
            strokeWidth={1.2}
            strokeLinecap="round"
          />
          <path
            d={drawing.mouth}
            fill={AVATAR_INK}
            stroke={AVATAR_INK}
            strokeWidth={1.15}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {worn ? (
            <g
              transform={wornPlace(worn, poseOf(first.face), size < SMALL_FACE)}
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              {accessoryMarks(worn, blob, color, size < SMALL_FACE).map((mark) => (
                <path
                  key={`${mark.d} ${mark.fill} ${mark.stroke}`}
                  d={mark.d}
                  fill={paint(mark.fill)}
                  stroke={paint(mark.stroke)}
                  strokeWidth={mark.width}
                  opacity={mark.opacity}
                />
              ))}
            </g>
          ) : null}
        </g>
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
  voice,
  playful,
}: {
  bot: Bot;
  face: AvatarFace;
  size?: number;
  dot?: boolean;
  voice?: () => number;
  playful?: boolean;
}) {
  const shown = shownFace(face, useContext(AvatarOnline));
  return (
    <BlobFace
      blob={bot.blob}
      accessory={bot.accessory}
      color={bot.color}
      face={shown}
      size={size}
      voice={shown === "offline" ? undefined : voice}
      playful={playful}
    >
      {dot && showsDot(shown) ? <i className="st need" /> : null}
    </BlobFace>
  );
}
