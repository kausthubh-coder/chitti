import { botName, nameOf } from "@chitti/core/bots.logic";
import { callPlace, captionLines } from "@chitti/core/call.logic";
import type { BotState, ChatItemOf } from "@chitti/core/protocol";
import { openCard } from "@chitti/core/state.logic";
import { AudioLines, ChevronDown, Maximize2, MessageCircle, Mic, MicOff, Phone, PhoneOff } from "lucide-react";
import {
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { navigate, useRoute } from "../../lib/router";
import { client, useChitti } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { Bubble, Film } from "../../ui/bubbles";
import { Card } from "../chat/Cards";
import { CallActivity } from "./CallActivity";
import { type CallSession, calls } from "./callSession";

type Call = ChatItemOf<"call">;

export function useCallSession() {
  return useSyncExternalStore(calls.subscribe, calls.get);
}

export function callOf(s: BotState | undefined, callId: string | null): Call | null {
  const item = callId ? s?.items.find((i) => i.id === callId) : undefined;
  return item?.kind === "call" ? item : null;
}

export function clock(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

const onCall = (session: CallSession) => session.phase === "connecting" || session.phase === "live";

export function useCallHere(botId: string | null) {
  const session = useCallSession();
  return callPlace({ onCall: onCall(session), botId: session.botId, full: !session.minimized }, botId);
}

function useCallClock(answeredAt: number | null) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!answeredAt) return;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      setNow(Date.now());
      timer = setTimeout(tick, 1005 - ((Date.now() - answeredAt) % 1000));
    };
    tick();
    return () => clearTimeout(timer);
  }, [answeredAt]);
  return answeredAt ? clock(now - answeredAt) : null;
}

function useStatus(s: BotState) {
  const session = useCallSession();
  const call = callOf(s, session.callId);
  const time = useCallClock(call?.answeredAt ?? null);
  if (session.phase === "connecting") return "Connecting…";
  return time ?? "Ringing…";
}

function ringing(bots: Record<string, BotState>, skip: string | null) {
  for (const s of Object.values(bots)) {
    if (s.call?.status !== "ringing" || s.call.id === skip) continue;
    const item = callOf(s, s.call.id);
    if (item?.from === "bot") return { s, item };
  }
  return null;
}

function useVoiceLevel(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    let frame = 0;
    const tick = () => {
      ref.current?.style.setProperty("--level", calls.level().toFixed(3));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [ref]);
}

function Talking({ s, size }: { s: BotState; size: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useVoiceLevel(ref);
  return (
    <div className="talking" ref={ref}>
      <Avatar bot={s.bot} face="listening" size={size} dot={false} voice />
    </div>
  );
}

function Wave() {
  const ref = useRef<HTMLSpanElement>(null);
  useVoiceLevel(ref);
  return (
    <span className="wave" ref={ref} aria-hidden="true">
      <i />
      <i />
      <i />
      <i />
      <i />
    </span>
  );
}

function Captions({ call, captions }: { call: Call; captions: { you?: string; bot?: string } }) {
  const { state } = useChitti();
  const { earlier, now } = captionLines(call.lines, captions);
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !(now?.text || earlier?.text)) return;
    const follow = () => {
      el.scrollTop = el.scrollHeight;
    };
    follow();
    const observer = new ResizeObserver(follow);
    observer.observe(el);
    return () => observer.disconnect();
  }, [now?.text, earlier?.text]);
  return (
    <div className="captions" ref={ref}>
      {[earlier, now].map((line, i) =>
        line ? (
          <p key={line.role} className={`cline${i === 1 ? " now" : ""}`}>
            <b>{line.role === "you" ? "You" : nameOf(state, call.botId)}</b>
            {line.text}
          </p>
        ) : null,
      )}
    </div>
  );
}

function muteKey(e: KeyboardEvent) {
  const target = e.target as HTMLElement;
  if (e.key.toLowerCase() !== "m" || e.ctrlKey || e.metaKey || e.altKey) return;
  if (target.closest("input, textarea, [contenteditable='true']")) return;
  e.preventDefault();
  calls.toggleMute();
}

function MuteNote() {
  const session = useCallSession();
  return (
    <span className="sr-only" aria-live="polite">
      {session.muted ? "Muted" : ""}
    </span>
  );
}

const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const EASE = "cubic-bezier(0.32, 0.72, 0, 1)";
const OPEN = "inset(0px 0px 0px 0px round 0px)";

function stripClip(screen: HTMLElement) {
  const strip = screen.parentElement?.querySelector<HTMLElement>(".callstrip");
  if (!strip) return null;
  const a = screen.getBoundingClientRect();
  const b = strip.getBoundingClientRect();
  return `inset(${b.top - a.top}px ${a.right - b.right}px ${a.bottom - b.bottom}px ${b.left - a.left}px round 26px)`;
}

function focusStrip(screen: HTMLElement | null) {
  requestAnimationFrame(() =>
    screen?.ownerDocument.querySelector<HTMLElement>(".callstrip button[data-expand]")?.focus(),
  );
}

export function CallFull({ s, phone }: { s: BotState; phone: boolean }) {
  const session = useCallSession();
  const { captions } = useChitti();
  const status = useStatus(s);
  const ref = useRef<HTMLDivElement>(null);
  const closing = useRef(false);
  const call = callOf(s, session.callId);
  const card = openCard(s);
  const pending = card && call && card.at >= call.at ? card : null;
  const name = botName(s.bot);

  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, []);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const from = stripClip(el);
    if (!from || still()) return;
    el.animate(
      [
        { clipPath: from, opacity: 0.5 },
        { opacity: 1, offset: 0.2 },
        { clipPath: OPEN, opacity: 1 },
      ],
      { duration: 480, easing: EASE },
    );
    el.querySelector(".callbody")?.animate(
      [
        { opacity: 0, transform: "translateY(-24px) scale(0.96)" },
        { opacity: 1, transform: "none" },
      ],
      { duration: 400, delay: 80, easing: EASE, fill: "backwards" },
    );
  }, []);

  const minimize = () => {
    const el = ref.current;
    if (closing.current) return;
    const to = el ? stripClip(el) : null;
    if (!el || !to || still()) {
      calls.minimize(true);
      focusStrip(el);
      return;
    }
    closing.current = true;
    el.querySelector(".callbody")?.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: 160,
      easing: "ease-in",
      fill: "forwards",
    });
    el.animate(
      [
        { clipPath: OPEN, opacity: 1 },
        { opacity: 1, offset: 0.7 },
        { clipPath: to, opacity: 0 },
      ],
      { duration: 360, easing: "cubic-bezier(0.3, 0, 0.2, 1)", fill: "forwards" },
    ).onfinish = () => {
      calls.minimize(true);
      focusStrip(el);
    };
  };

  return (
    <div
      ref={ref}
      tabIndex={-1}
      className={`callscreen bot-${s.bot.color}`}
      role="dialog"
      aria-modal={phone}
      aria-label={`Call with ${name}`}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          minimize();
          return;
        }
        muteKey(e);
      }}
    >
      <div className="callbody">
        <div className="sbar-space" />
        <div className="calltop">
          <Bubble type="button" className="fab" onClick={minimize} aria-label="Minimize call" title="Minimize (Esc)">
            <ChevronDown className="i" />
          </Bubble>
          <div className="ttl">
            <b>{name}</b>
            <span>{status}</span>
          </div>
          <span className="fab ghost" />
        </div>
        <div className="callstage">
          <Talking s={s} size={pending ? 84 : 120} />
        </div>
        {call ? <Captions call={call} captions={captions[call.id] ?? {}} /> : <div className="captions" />}
        {call && session.phase === "live" ? <CallActivity key={call.id} call={call} /> : null}
        {pending ? (
          <div className="callcard">
            <Card item={pending} working={false} />
          </div>
        ) : null}
        <div className="callctl">
          <button
            type="button"
            onClick={calls.toggleMute}
            aria-pressed={session.muted}
            aria-label="Mute"
            title="Mute (M)"
          >
            <span className={`k${session.muted ? " on" : ""}`}>
              <Film tone={session.muted ? "ink" : "quiet"} />
              {session.muted ? <MicOff className="i" /> : <Mic className="i" />}
            </span>
            Mute
          </button>
          <button type="button" onClick={minimize} aria-label="Show the chat">
            <span className="k">
              <Film />
              <MessageCircle className="i" />
            </span>
            Chat
          </button>
          <button type="button" onClick={calls.end} aria-label="End call">
            <span className="k end">
              <Film tone="decline" />
              <PhoneOff className="i" />
            </span>
            End
          </button>
        </div>
      </div>
      <MuteNote />
    </div>
  );
}

export function CallStrip({ s }: { s: BotState }) {
  const session = useCallSession();
  const status = useStatus(s);
  const name = botName(s.bot);
  return (
    <section className={`callstrip bot-${s.bot.color}`} aria-label={`Call with ${name}`} onKeyDown={muteKey}>
      <div className="r1">
        <Talking s={s} size={36} />
        <div className="who">
          <b>{name}</b>
          <span>{status}</span>
        </div>
        <Wave />
        <Bubble
          type="button"
          className="fab mini"
          data-expand
          onClick={() => calls.minimize(false)}
          aria-label="Full screen call"
          title="Full screen"
        >
          <Maximize2 className="i s" />
        </Bubble>
      </div>
      <div className="r2">
        <button
          type="button"
          className={`ctl${session.muted ? " on" : ""}`}
          onClick={calls.toggleMute}
          aria-pressed={session.muted}
          title="Mute (M)"
        >
          <Film tone={session.muted ? "ink" : "quiet"} />
          {session.muted ? <MicOff className="i s" /> : <Mic className="i s" />}
          Mute
        </button>
        <button type="button" className="ctl end" onClick={calls.end} aria-label="End call">
          <Film tone="decline" />
          <PhoneOff className="i s" />
          End
        </button>
      </div>
      <MuteNote />
    </section>
  );
}

export function CallSaying({ s }: { s: BotState }) {
  const session = useCallSession();
  const { captions } = useChitti();
  const call = callOf(s, session.callId);
  if (!call) return null;
  const { now } = captionLines(call.lines, captions[call.id] ?? {});
  if (!now) return null;
  const mine = now.role === "you";
  return (
    <div className={`msg saying${mine ? " me" : ""}${now.live ? " live" : ""}`}>
      <span className="said">
        {mine ? <Mic className="i" /> : <AudioLines className="i" />}
        {now.live ? (mine ? "You're saying" : "Saying") : "Said"}
      </span>
      {now.text}
    </div>
  );
}

function Elsewhere({ s, phone }: { s: BotState; phone: boolean }) {
  const status = useStatus(s);
  return (
    <button
      type="button"
      className={`callbar${phone ? "" : " desk"}`}
      onClick={() => {
        calls.minimize(false);
        navigate({ name: "bot", botId: s.bot.id });
      }}
    >
      <Phone className="i s" />
      {botName(s.bot)} · {status}
      <span className="grow" />
      Return to call
    </button>
  );
}

function Incoming({ s, call, phone }: { s: BotState; call: Call; phone: boolean }) {
  const decline = () => client.send({ type: "call.decline", botId: s.bot.id, callId: call.id });
  const textInstead = () => {
    decline();
    navigate({ name: "bot", botId: s.bot.id });
  };
  const answer = () => {
    navigate({ name: "bot", botId: s.bot.id });
    calls.answer(s.bot.id, call.id);
  };
  if (!phone)
    return (
      <div className="calltoast" role="alertdialog" aria-label={`${botName(s.bot)} is calling`}>
        <Avatar bot={s.bot} face="calling" size={40} dot={false} />
        <div className="grow">
          <b>{botName(s.bot)} is calling</b>
          <span>{call.reason}</span>
        </div>
        <button type="button" className="round no" onClick={decline} aria-label="Decline">
          <PhoneOff className="i" />
        </button>
        <button type="button" className="round yes" onClick={answer} aria-label="Answer">
          <Phone className="i" />
        </button>
      </div>
    );
  return (
    <div
      className={`callscreen ringing bot-${s.bot.color}`}
      role="alertdialog"
      aria-label={`${botName(s.bot)} is calling`}
    >
      <div className="sbar-space" />
      <div className="ringlbl">
        <Phone className="i s" />
        Chitti call
      </div>
      <div className="callstage">
        <span className="ring" />
        <span className="ring r2" />
        <span className="ring r3" />
        <Avatar bot={s.bot} face="calling" size={128} dot={false} />
      </div>
      <div className="ringwho">{botName(s.bot)}</div>
      {call.reason ? <p className="ringwhy">“{call.reason}”</p> : null}
      <span className="grow" />
      <div className="quick">
        <button type="button" onClick={textInstead}>
          Text me instead
        </button>
      </div>
      <div className="ringbtns">
        <button type="button" onClick={decline} aria-label="Decline">
          <span className="round no">
            <PhoneOff className="i" />
          </span>
          Decline
        </button>
        <button type="button" onClick={answer} aria-label="Answer">
          <span className="round yes">
            <Phone className="i" />
          </span>
          Answer
        </button>
      </div>
    </div>
  );
}

export function CallLayer({ phone }: { phone: boolean }) {
  const session = useCallSession();
  const route = useRoute();
  const { state } = useChitti();
  const s = session.botId ? state.bots[session.botId] : undefined;
  const call = callOf(s, session.callId);
  const over = Boolean(call && call.status !== "ringing" && call.status !== "live");
  const here = useCallHere(route.name === "bot" ? route.botId : null);
  useEffect(() => {
    if (over) calls.ended();
  }, [over]);
  useEffect(() => {
    if (session.phase !== "error") return;
    const timer = setTimeout(calls.dismiss, 6000);
    return () => clearTimeout(timer);
  }, [session.phase]);
  const incoming = ringing(state.bots, session.phase === "idle" || session.phase === "error" ? null : session.callId);
  return (
    <>
      {s && here === "elsewhere" ? <Elsewhere s={s} phone={phone} /> : null}
      {incoming ? <Incoming s={incoming.s} call={incoming.item} phone={phone} /> : null}
      {session.phase === "error" ? (
        <div className="callerr" role="alert">
          {session.error}
          <button type="button" onClick={calls.dismiss}>
            OK
          </button>
        </div>
      ) : null}
    </>
  );
}
