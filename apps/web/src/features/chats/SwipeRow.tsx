import { Eye, EyeOff, Mail, MailOpen, Pin, PinOff } from "lucide-react";
import { type PointerEvent, type ReactNode, useEffect, useRef, useState } from "react";
import type { RowAction } from "./RowMenu";

const LEFT_PX = 76;
const RIGHT_PX = -132;
const LOCK_PX = 10;
const HIDE_AT = 0.58;
const READ_AT = 0.5;
const ICONS = { pin: Pin, unpin: PinOff, read: MailOpen, unread: Mail, hide: EyeOff, show: Eye } as const;

type Drag = { x: number; y: number; from: number; at: number; on: boolean };

export function SwipeRow({
  read,
  pin,
  hide,
  children,
  ...row
}: {
  read: RowAction | null;
  pin: RowAction;
  hide: RowAction | null;
  children: ReactNode;
  "data-row": string;
  "data-kind": string;
}) {
  const root = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const swiped = useRef(false);
  const [rest, setRest] = useState<number | null>(null);

  const place = (x: number, smooth: boolean) => {
    const el = root.current;
    if (!el) return;
    const width = el.offsetWidth;
    el.toggleAttribute("data-drag", !smooth);
    el.toggleAttribute("data-hides", hide !== null && -x > width * HIDE_AT);
    el.toggleAttribute("data-reads", read !== null && x > width * READ_AT);
    el.style.setProperty("--x", `${x}px`);
    el.style.setProperty("--l", String(Math.max(0, Math.min(1, x / LEFT_PX))));
    el.style.setProperty("--r", String(Math.max(0, Math.min(1, x / RIGHT_PX))));
  };
  const settle = (x: number) => {
    place(x, true);
    setRest(x);
  };
  const close = () => settle(0);
  const run = (action: RowAction) => {
    close();
    void action.run();
  };

  useEffect(() => {
    if (!rest) return;
    const outside = (event: globalThis.PointerEvent) => {
      if (root.current?.contains(event.target as Node)) return;
      place(0, true);
      setRest(0);
    };
    addEventListener("pointerdown", outside, true);
    return () => removeEventListener("pointerdown", outside, true);
  });

  const end = () => {
    const last = drag.current;
    drag.current = null;
    if (!last?.on) return;
    const width = root.current?.offsetWidth ?? 390;
    if (hide && -last.at > width * HIDE_AT) {
      place(-width, true);
      setTimeout(() => run(hide), 230);
    } else if (read && last.at > width * READ_AT) run(read);
    else settle(read && last.at > 40 ? LEFT_PX : last.at < -56 ? (hide ? RIGHT_PX : -LEFT_PX) : 0);
  };
  const button = (action: RowAction, tone: string) => {
    const Icon = ICONS[action.icon];
    return (
      <button type="button" className={tone} aria-label={action.label} onClick={() => run(action)}>
        <Icon className="i" />
      </button>
    );
  };
  return (
    <div
      {...row}
      ref={root}
      className="swipe"
      onPointerDown={(event: PointerEvent) => {
        swiped.current = false;
        if (event.pointerType !== "mouse")
          drag.current = { x: event.clientX, y: event.clientY, from: rest ?? 0, at: rest ?? 0, on: false };
      }}
      onPointerMove={(event: PointerEvent) => {
        const now = drag.current;
        if (!now) return;
        const x = event.clientX - now.x;
        const y = event.clientY - now.y;
        if (!now.on) {
          if (Math.abs(y) > LOCK_PX && Math.abs(y) > Math.abs(x)) drag.current = null;
          if (Math.abs(x) < LOCK_PX || !drag.current) return;
          now.on = true;
          now.x = event.clientX;
          swiped.current = true;
          if (rest === null) setRest(0);
          root.current?.setPointerCapture(event.pointerId);
          return;
        }
        now.at = Math.min(now.from + x, read ? Number.POSITIVE_INFINITY : 0);
        place(now.at, false);
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onClickCapture={(event) => {
        const onAction = (event.target as Element).closest(".under");
        if (onAction) return;
        if (swiped.current || rest) event.stopPropagation();
        if (!swiped.current && rest) close();
      }}
    >
      {rest === null ? null : (
        <div className="under" inert={rest === 0}>
          <span className="l">{read ? button(read, "strong") : null}</span>
          <span className="r">
            {button(pin, "")}
            {hide ? button(hide, "stretch") : null}
          </span>
        </div>
      )}
      {children}
    </div>
  );
}
