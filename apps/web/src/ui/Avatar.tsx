import type { BotStatus } from "@chitti/core/bots.logic";
import type { Bot } from "@chitti/core/protocol";
import type { ReactNode } from "react";

const BLOBS = [
  "M12 1.8c5.6 0 10.2 3.9 10.2 10.1 0 6.1-4.4 10.3-10.2 10.3S1.8 18 1.8 11.9C1.8 5.7 6.4 1.8 12 1.8z",
  "M12.6 2c5.2.3 9.6 4.6 9.4 10.4-.2 5.6-4.6 9.8-10.3 9.6C6 21.8 1.8 17.6 2 11.8 2.2 6 6.9 1.7 12.6 2z",
  "M11.4 2.2c6-.6 10.9 3.6 10.6 9.6-.3 6-4.6 10.4-10.5 10.2C5.8 21.8 2 17.8 2 12.2 2 6.9 5.9 2.8 11.4 2.2z",
];
const W = "#fff";
const P = "#17140f";

function Eyes({ status }: { status: BotStatus }) {
  if (status === "work")
    return (
      <g className="eyes">
        <ellipse cx="8.8" cy="11" rx="2.2" ry="2.7" fill={W} />
        <ellipse cx="15.2" cy="11" rx="2.2" ry="2.7" fill={W} />
        <g className="pp" style={{ transform: "translate(1px,0.4px)" }}>
          <circle cx="8.8" cy="11" r="1.15" fill={P} />
          <circle cx="15.2" cy="11" r="1.15" fill={P} />
        </g>
      </g>
    );
  if (status === "need")
    return (
      <g className="eyes">
        <circle cx="8.6" cy="10.6" r="2.9" fill={W} />
        <circle cx="15.4" cy="10.6" r="2.9" fill={W} />
        <g className="pp">
          <circle cx="8.6" cy="10.6" r="1.5" fill={P} />
          <circle cx="15.4" cy="10.6" r="1.5" fill={P} />
        </g>
      </g>
    );
  return (
    <g className="eyes">
      <path
        d="M6.6 12q2.2-2.8 4.4 0M13 12q2.2-2.8 4.4 0"
        stroke={P}
        strokeWidth="1.6"
        fill="none"
        strokeLinecap="round"
      />
    </g>
  );
}

export function BlobFace({
  blob,
  color,
  status,
  size,
  delay,
  children,
}: {
  blob: number;
  color: string;
  status: BotStatus;
  size: number;
  delay: number;
  children?: ReactNode;
}) {
  return (
    <span
      className={`av blob ${status}`}
      style={{ width: size, height: size, ["--d" as string]: `${delay}s` }}
      aria-hidden="true"
    >
      <svg viewBox="0 0 24 24">
        <g className="body">
          <path d={BLOBS[blob] ?? BLOBS[0]} style={{ fill: `var(--${color})` }} />
          <Eyes status={status} />
        </g>
      </svg>
      {children}
    </span>
  );
}

export function Avatar({
  bot,
  status,
  size = 40,
  dot = true,
}: {
  bot: Bot;
  status: BotStatus;
  size?: number;
  dot?: boolean;
}) {
  return (
    <BlobFace blob={bot.blob} color={bot.color} status={status} size={size} delay={-((bot.id.charCodeAt(0) % 7) * 0.7)}>
      {dot && status !== "done" ? <i className={`st ${status}`} /> : null}
    </BlobFace>
  );
}

export function followPointer(root: HTMLElement) {
  const onMove = (e: PointerEvent) => {
    for (const a of root.querySelectorAll<HTMLElement>(".av.blob:not(.done)")) {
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
