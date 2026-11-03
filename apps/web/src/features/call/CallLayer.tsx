import { botName, nameOf } from "@chitti/core/bots.logic";
import type { BotState, ChatItemOf } from "@chitti/core/protocol";
import { openCard } from "@chitti/core/state.logic";
import { ChevronDown, MessageCircle, Mic, MicOff, Phone, PhoneOff } from "lucide-react";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { navigate } from "../../lib/router";
import { client, useChitti, useNow } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { Bubble, Film, Pane } from "../../ui/bubbles";
import { Card } from "../chat/Cards";
import { calls } from "./callSession";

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

function ringing(bots: Record<string, BotState>, skip: string | null) {
  for (const s of Object.values(bots)) {
    if (s.call?.status !== "ringing" || s.call.id === skip) continue;
    const item = callOf(s, s.call.id);
    if (item?.from === "bot") return { s, item };
  }
  return null;
}

function Talking({ s, size }: { s: BotState; size: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let frame = 0;
    const tick = () => {
      const level = calls.level();
      if (ref.current)
        ref.current.style.transform = `scale(${(1 + level * 0.18).toFixed(3)}, ${(1 - level * 0.1).toFixed(3)})`;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <div className="talking" ref={ref}>
      <Avatar bot={s.bot} status="work" size={size} dot={false} />
    </div>
  );
}

function Captions({ call, captions }: { call: Call; captions: { you?: string; bot?: string } }) {
  const { state } = useChitti();
  const last = (role: "you" | "bot") => [...call.lines].reverse().find((l) => l.role === role)?.text ?? "";
  const current = captions.bot ? "bot" : captions.you ? "you" : (call.lines.at(-1)?.role ?? "bot");
  const other = current === "bot" ? "you" : "bot";
  const line = (role: "you" | "bot", now: boolean) => {
    const text = (now ? captions[role] : "") || last(role);
    return text ? (
      <p key={role} className={`cline${now ? " now" : ""}`}>
        <b>{role === "you" ? "You" : nameOf(state, call.botId)}</b>
        {text}
      </p>
    ) : null;
  };
  return (
    <div className="captions">
      {line(other, false)}
      {line(current, true)}
    </div>
  );
}

function DoingNow({ s, call }: { s: BotState; call: Call }) {
  const steps = [...s.items]
    .reverse()
    .find((i): i is ChatItemOf<"steps"> => i.kind === "steps" && i.open && i.at >= call.at);
  if (!steps) return null;
  return (
    <div className="doingnow" role="status">
      <Avatar bot={s.bot} status="work" size={26} dot={false} />
      <span className="shimmer">{steps.steps.at(-1)?.title ?? "Working"}</span>
    </div>
  );
}

function Controls({ botId, compact }: { botId: string; compact: boolean }) {
  const session = useCallSession();
  return (
    <div className={`callctl${compact ? " compact" : ""}`}>
      <button type="button" onClick={calls.toggleMute} aria-pressed={session.muted} aria-label="Mute">
        <span className={`k${session.muted ? " on" : ""}`}>
          <Film tone={session.muted ? "ink" : "quiet"} />
          {session.muted ? <MicOff className="i" /> : <Mic className="i" />}
        </span>
        {compact ? null : "Mute"}
      </button>
      <button
        type="button"
        onClick={() => {
          calls.minimize(true);
          navigate({ name: "bot", botId });
        }}
        aria-label="Open the chat"
      >
        <span className="k">
          <Film />
          <MessageCircle className="i" />
        </span>
        {compact ? null : "Chat"}
      </button>
      <button type="button" onClick={calls.end} aria-label="End call">
        <span className="k end">
          <Film tone="decline" />
          <PhoneOff className="i" />
        </span>
        {compact ? null : "End"}
      </button>
    </div>
  );
}

function InCall({ s, phone }: { s: BotState; phone: boolean }) {
  const session = useCallSession();
  const { captions } = useChitti();
  const now = useNow(1000);
  const call = callOf(s, session.callId);
  const status =
    session.phase === "connecting" ? "Connecting…" : call?.answeredAt ? clock(now - call.answeredAt) : "Ringing…";
  const card = openCard(s);
  const pending = card && call && card.at >= call.at ? card : null;
  if (!phone)
    return (
      <Pane family="toast" className="callpip" role="dialog" aria-label={`Call with ${botName(s.bot)}`}>
        <div className="piphead">
          <Talking s={s} size={40} />
          <div>
            <b>{botName(s.bot)}</b>
            <span>{status}</span>
          </div>
        </div>
        {call ? <Captions call={call} captions={captions[call.id] ?? {}} /> : null}
        {call ? <DoingNow s={s} call={call} /> : null}
        <Controls botId={s.bot.id} compact />
      </Pane>
    );
  if (session.minimized)
    return (
      <button type="button" className="callbar" onClick={() => calls.minimize(false)}>
        <span className="wave" aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
        </span>
        {botName(s.bot)} · {status}
        <span className="grow" />
        Tap to return
      </button>
    );
  return (
    <div className={`callscreen bot-${s.bot.color}`} role="dialog" aria-label={`Call with ${botName(s.bot)}`}>
      <div className="sbar-space" />
      <div className="calltop">
        <Bubble type="button" className="fab" onClick={() => calls.minimize(true)} aria-label="Minimize call">
          <ChevronDown className="i" />
        </Bubble>
        <div className="ttl">
          <b>{botName(s.bot)}</b>
          <span>{status}</span>
        </div>
        <span className="fab ghost" />
      </div>
      <div className="callstage">
        <Talking s={s} size={pending ? 84 : 120} />
      </div>
      {call ? <Captions call={call} captions={captions[call.id] ?? {}} /> : <div className="captions" />}
      {call ? <DoingNow s={s} call={call} /> : null}
      {pending ? (
        <div className="callcard">
          <Card item={pending} working={false} />
        </div>
      ) : null}
      <Controls botId={s.bot.id} compact={false} />
    </div>
  );
}

function Incoming({ s, call, phone }: { s: BotState; call: Call; phone: boolean }) {
  const decline = () => client.send({ type: "call.decline", botId: s.bot.id, callId: call.id });
  const textInstead = () => {
    decline();
    navigate({ name: "bot", botId: s.bot.id });
  };
  const answer = () => calls.answer(s.bot.id, call.id);
  if (!phone)
    return (
      <div className="calltoast" role="alertdialog" aria-label={`${botName(s.bot)} is calling`}>
        <Avatar bot={s.bot} status="need" size={40} dot={false} />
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
        <Avatar bot={s.bot} status="need" size={128} dot={false} />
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
  const { state } = useChitti();
  const s = session.botId ? state.bots[session.botId] : undefined;
  const call = callOf(s, session.callId);
  const over = Boolean(call && call.status !== "ringing" && call.status !== "live");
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
      {s && (session.phase === "connecting" || session.phase === "live") ? <InCall s={s} phone={phone} /> : null}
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
