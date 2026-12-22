import { botName, nameOf } from "@chitti/core/bots.logic";
import { callVoiceLabel, transcript } from "@chitti/core/call.logic";
import { openRequests } from "@chitti/core/chat.logic";
import type { BotState } from "@chitti/core/protocol";
import { MessageCircle, Mic, MicOff, Settings, X } from "lucide-react";
import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { navigate } from "../../lib/router";
import { useChitti } from "../../lib/store";
import { OpenCard } from "../chat/Card";
import { CallSettings } from "./CallSettings";
import { CallBars, CallFace } from "./CallSound";
import { type CallPanel, calls } from "./callSession";
import { type Call, callOf, onCall, useCallSession } from "./useCall";
import "./call.css";

const EDGE = 8;
const SHUT = 48;

function useDragged() {
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState({ x: 0, y: 0 });
  const place = useRef(at);
  const move = useCallback((x: number, y: number) => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    const from = place.current;
    const within = (to: number, start: number, size: number, room: number) =>
      Math.min(Math.max(to, EDGE - start), Math.max(EDGE - start, room - EDGE - size - start));
    place.current = {
      x: within(x, box.left - from.x, box.width, window.innerWidth),
      y: within(y, box.top - from.y, box.height, window.innerHeight),
    };
    setAt(place.current);
  }, []);
  useEffect(() => {
    const fit = () => move(place.current.x, place.current.y);
    const size = new ResizeObserver(fit);
    if (ref.current) size.observe(ref.current);
    addEventListener("resize", fit);
    return () => {
      size.disconnect();
      removeEventListener("resize", fit);
    };
  }, [move]);
  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    const el = e.currentTarget;
    const start = { x: e.clientX - place.current.x, y: e.clientY - place.current.y };
    el.setPointerCapture(e.pointerId);
    const drag = (to: globalThis.PointerEvent) => move(to.clientX - start.x, to.clientY - start.y);
    const drop = () => {
      el.removeEventListener("pointermove", drag);
      el.removeEventListener("lostpointercapture", drop);
    };
    el.addEventListener("pointermove", drag);
    el.addEventListener("lostpointercapture", drop);
  };
  return { ref, at, onPointerDown };
}

function useWords(s: BotState, call: Call | null) {
  const session = useCallSession();
  const { state } = useChitti();
  const card = openRequests(state.cards, s.bot.id).at(-1);
  return {
    lines: call ? transcript(call.lines, session.captions) : [],
    doing: session.notice ?? (session.voice === "thinking" ? session.activity : null),
    pending: card && call && (card.postedAt ?? 0) >= call.at ? card : null,
  };
}

function Transcript({ s, lines, doing, pending }: { s: BotState } & ReturnType<typeof useWords>) {
  const { state } = useChitti();
  const end = useRef<HTMLDivElement>(null);
  const newest = `${lines.length}:${lines.at(-1)?.text.length}:${doing}:${pending?.id}`;
  useLayoutEffect(() => {
    if (newest) end.current?.scrollIntoView({ block: "end" });
  }, [newest]);
  return (
    <section className="calllines" aria-label="Transcript">
      {lines.map((line, i) => (
        <p key={line.live ? line.role : i} className={line.role === "you" ? "mine" : "theirs"}>
          <span className="sr-only">{line.role === "you" ? "You: " : `${nameOf(state, s.bot.id)}: `}</span>
          {line.text}
        </p>
      ))}
      {doing ? <p className="calldoing">{doing}</p> : null}
      {pending ? <OpenCard card={pending} /> : null}
      <div ref={end} />
    </section>
  );
}

function RoundButton({
  label,
  title,
  on,
  open,
  end,
  onClick,
  children,
}: {
  label: string;
  title?: string;
  on?: boolean;
  open?: boolean;
  end?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={`callround${on || open ? " on" : ""}${end ? " end" : ""}`}
      aria-label={label}
      title={title ?? label}
      aria-pressed={on}
      aria-expanded={open}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function Handle({ open, body }: { open: boolean; body: React.RefObject<HTMLDivElement | null> }) {
  const dragged = useRef(false);
  const onPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    const el = e.currentTarget;
    const panel = body.current;
    if (e.button !== 0 || !panel) return;
    const from = e.clientY - (open ? panel.offsetHeight : 0);
    dragged.current = false;
    el.setPointerCapture(e.pointerId);
    let height = 0;
    const drag = (to: globalThis.PointerEvent) => {
      if (!dragged.current && Math.abs(to.clientY - e.clientY) < 4) return;
      if (!dragged.current && !open) calls.show("transcript");
      dragged.current = true;
      height = Math.max(0, to.clientY - from);
      panel.style.height = `${height}px`;
    };
    const drop = () => {
      el.removeEventListener("pointermove", drag);
      el.removeEventListener("lostpointercapture", drop);
      if (!dragged.current || height >= SHUT) return;
      panel.style.height = "";
      calls.show("none");
    };
    el.addEventListener("pointermove", drag);
    el.addEventListener("lostpointercapture", drop);
  };
  return (
    <button
      type="button"
      className="callhandle"
      aria-label={open ? "Hide transcript" : "Show transcript"}
      aria-expanded={open}
      onPointerDown={onPointerDown}
      onClick={() => {
        if (!dragged.current) calls.show(open ? "none" : "transcript");
        dragged.current = false;
      }}
    />
  );
}

function Problem({ s }: { s: BotState }) {
  const { error, noVoice } = useCallSession();
  const fix = () => {
    calls.dismiss();
    if (noVoice) navigate({ name: "settings" });
    else calls.start(s.bot.id);
  };
  return (
    <div className="callask" role="alert">
      <CallFace bot={s.bot} size={44} />
      <p>{error}</p>
      <RoundButton label="Close" onClick={calls.dismiss}>
        <X className="i" />
      </RoundButton>
      <div className="callacts">
        <button type="button" className="main" onClick={fix}>
          {noVoice ? "Open Settings" : "Try again"}
        </button>
      </div>
    </div>
  );
}

function Second({ s, next }: { s: BotState; next: BotState }) {
  const session = useCallSession();
  const other = botName(next.bot);
  const verb = session.next?.callId ? "answer" : "call";
  return (
    <div className="callask" role="alertdialog" aria-label={`End this call and ${verb} ${other}?`}>
      <CallFace bot={s.bot} size={44} />
      <p>
        You're on a call with {botName(s.bot)}. End it and {verb} {other}?
      </p>
      <div className="callacts">
        <button type="button" onClick={calls.keepCall}>
          Stay
        </button>
        <button
          type="button"
          className="main"
          onClick={() => {
            navigate({ name: "bot", botId: next.bot.id });
            calls.takeNext();
          }}
        >
          End and {verb}
        </button>
      </div>
    </div>
  );
}

function muteKey(e: KeyboardEvent) {
  const target = e.target as HTMLElement;
  if (e.key.toLowerCase() !== "m" || e.ctrlKey || e.metaKey || e.altKey) return;
  if (target.closest("input, textarea, select, [contenteditable='true']")) return;
  e.preventDefault();
  calls.toggleMute();
}

export function CallCard({ s, phone }: { s: BotState; phone: boolean }) {
  const { state } = useChitti();
  const session = useCallSession();
  const dragged = useDragged();
  const body = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLElement>(null);
  const call = callOf(s, session.callId);
  const next = session.next ? state.bots[session.next.botId] : undefined;
  const live = onCall(session);
  const panel: CallPanel = session.panel ?? (phone ? "transcript" : "none");
  const rest: CallPanel = phone ? "transcript" : "none";
  const words = useWords(s, call);
  const spoken = words.lines.length > 0 || !!words.doing || !!words.pending;
  const open = panel === "settings" || (panel === "transcript" && spoken);
  const name = botName(s.bot);
  const askId = words.pending?.id;
  const modal = phone && live && panel !== "none" && !next;
  const waiting =
    session.phase === "connecting"
      ? session.callId
        ? "Connecting…"
        : "Calling…"
      : session.reconnecting
        ? "Reconnecting…"
        : null;

  useEffect(() => {
    if (askId) calls.show("transcript");
  }, [askId]);
  useEffect(() => {
    if (modal) card.current?.focus({ preventScroll: true });
  }, [modal]);

  const back = () => calls.show(panel === "settings" ? rest : "none");
  const settings = (
    <RoundButton
      label="Call settings"
      open={panel === "settings"}
      onClick={() => calls.show(panel === "settings" ? rest : "settings")}
    >
      <Settings className="i" />
    </RoundButton>
  );
  const mute = (
    <RoundButton label="Mute" title="Mute (M)" on={session.muted} onClick={calls.toggleMute}>
      {session.muted ? <MicOff className="i" /> : <Mic className="i" />}
    </RoundButton>
  );
  const hangUp = (
    <RoundButton label="End call" end onClick={calls.end}>
      <X className="i" />
    </RoundButton>
  );
  const sound = waiting ? (
    <span className="callwait">{waiting}</span>
  ) : (
    <button
      type="button"
      className="callsound"
      aria-label="Stop talking"
      title="Stop talking, or just talk over it"
      disabled={session.voice !== "speaking"}
      onPointerDown={(e) => session.voice === "speaking" && e.stopPropagation()}
      onClick={calls.interrupt}
    >
      <CallBars count={phone ? 20 : 29} />
    </button>
  );

  return (
    <>
      {modal ? <button type="button" className="callscrim" aria-label="Show the chat" onClick={back} /> : null}
      <div
        className={`callplace ${phone ? "phone" : "desk"}`}
        ref={dragged.ref}
        style={phone ? undefined : { translate: `${dragged.at.x}px ${dragged.at.y}px` }}
      >
        <section
          ref={card}
          tabIndex={-1}
          className={`callcard ${s.bot.color}`}
          style={{ ["--c" as string]: `var(--${s.bot.color})` }}
          {...(modal ? { role: "dialog", "aria-modal": true } : {})}
          aria-label={live ? `Call with ${name}` : `Call to ${name}`}
          onKeyDown={(e) => {
            if (e.key === "Escape" && open && live) {
              e.preventDefault();
              return back();
            }
            if (live) muteKey(e);
          }}
        >
          {session.phase === "error" ? (
            <Problem s={s} />
          ) : next ? (
            <Second s={s} next={next} />
          ) : (
            <>
              <span className="sr-only" role="status">
                {waiting ?? callVoiceLabel(session.voice, session.muted)}
              </span>
              {phone ? (
                <div className="callrow">
                  <CallFace bot={s.bot} size={44} />
                  {sound}
                  {settings}
                  {mute}
                  {hangUp}
                </div>
              ) : (
                <>
                  <div className="callpill" onPointerDown={dragged.onPointerDown}>
                    <CallFace bot={s.bot} size={44} />
                    {sound}
                    <span className="callyou" aria-hidden="true">
                      K
                    </span>
                  </div>
                  <div className="callrow">
                    {settings}
                    <RoundButton
                      label="Transcript"
                      open={panel === "transcript"}
                      onClick={() => calls.show(panel === "transcript" ? "none" : "transcript")}
                    >
                      <MessageCircle className="i" />
                    </RoundButton>
                    {mute}
                    {hangUp}
                  </div>
                </>
              )}
              <div className={`callfold${open ? " open" : ""}`} inert={!open}>
                <div className="callbody" ref={body}>
                  {panel === "settings" ? <CallSettings bot={s.bot} /> : <Transcript s={s} {...words} />}
                </div>
              </div>
              {phone && (open || spoken) ? <Handle open={open} body={body} /> : null}
            </>
          )}
        </section>
      </div>
    </>
  );
}
