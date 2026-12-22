import { avatarFace } from "@chitti/core/avatar.logic";
import { botName, nameOf } from "@chitti/core/bots.logic";
import { callVoiceLabel, transcript } from "@chitti/core/call.logic";
import type { BotState } from "@chitti/core/protocol";
import { ChevronRight, MessageSquareText, Mic, MicOff, Volume2, X } from "lucide-react";
import { type KeyboardEvent, type ReactNode, type Ref, useEffect, useLayoutEffect, useRef } from "react";
import { navigate } from "../../lib/router";
import { useChitti } from "../../lib/store";
import { CallSettings } from "./CallSettings";
import { CallFace, CallWave } from "./CallSound";
import { type CallPanel, calls } from "./callSession";
import { callOf, onCall, useCallClock, useCallSession } from "./useCall";
import "./call.css";

function useGrowing() {
  const shell = useRef<HTMLElement>(null);
  const content = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const [outer, inner] = [shell.current, content.current];
    if (!outer || !inner) return;
    const fit = () => {
      outer.style.width = `${inner.offsetWidth}px`;
      outer.style.height = `${inner.offsetHeight}px`;
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(inner);
    return () => watch.disconnect();
  }, []);
  return { shell, content };
}

function Transcript({ s }: { s: BotState }) {
  const session = useCallSession();
  const { state } = useChitti();
  const call = callOf(s, session.callId);
  const lines = call ? transcript(call.lines, session.captions) : [];
  const doing = session.voice === "thinking" ? session.activity : null;
  const ref = useRef<HTMLElement>(null);
  const newest = `${lines.length}:${lines.at(-1)?.text.length}:${doing}`;
  useLayoutEffect(() => {
    const scroller = ref.current?.parentElement;
    if (newest && scroller) scroller.scrollTop = scroller.scrollHeight;
  }, [newest]);
  return (
    <section ref={ref} className="calllines" aria-label="Transcript">
      {lines.map((line, i) => (
        <p key={line.live ? line.role : i} className={line.role === "you" ? "mine" : "theirs"}>
          <span className="sr-only">{line.role === "you" ? "You: " : `${nameOf(state, s.bot.id)}: `}</span>
          {line.text}
        </p>
      ))}
      {doing ? <p className="calldoing">{doing}</p> : null}
      {lines.length || doing ? null : <p className="calldoing">Nothing said yet.</p>}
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

function PanelButton({ panel, label, children }: { panel: CallPanel; label: string; children: ReactNode }) {
  const open = useCallSession().panel === panel;
  return (
    <RoundButton label={label} open={open} onClick={() => calls.show(open ? "none" : panel)}>
      {children}
    </RoundButton>
  );
}

function OnCall({ s }: { s: BotState }) {
  const session = useCallSession();
  return (
    <>
      <div className="callrow">
        <PanelButton panel="settings" label="Sound and voice">
          <Volume2 className="i" />
        </PanelButton>
        <PanelButton panel="transcript" label="Transcript">
          <MessageSquareText className="i" />
        </PanelButton>
        <RoundButton label="Mute" title="Mute (M)" on={session.muted} onClick={calls.toggleMute}>
          {session.muted ? <MicOff className="i" /> : <Mic className="i" />}
        </RoundButton>
        <RoundButton label="End call" end onClick={calls.end}>
          <X className="i" />
        </RoundButton>
      </div>
      {session.notice ? <p className="callnote">{session.notice}</p> : null}
      {session.panel === "none" ? null : (
        <div className="callbody">
          {session.panel === "settings" ? <CallSettings bot={s.bot} /> : <Transcript s={s} />}
        </div>
      )}
    </>
  );
}

function Sound({ s }: { s: BotState }) {
  const session = useCallSession();
  const time = useCallClock(callOf(s, session.callId));
  if (session.phase === "connecting" || session.reconnecting)
    return (
      <span className="callwait" role="status">
        {session.reconnecting ? "Reconnecting…" : session.callId ? "Connecting…" : "Calling…"}
      </span>
    );
  return (
    <>
      <button
        type="button"
        className="callsound"
        aria-label="Stop talking"
        title="Stop talking, or just talk over it"
        disabled={session.voice !== "speaking"}
        onClick={calls.interrupt}
      >
        <CallWave />
      </button>
      <span className="calltime" role="timer">
        {time}
      </span>
      <span className="sr-only" role="status">
        {callVoiceLabel(session.voice, session.muted)}
      </span>
    </>
  );
}

function Ask({ text, children }: { text: string; children: ReactNode }) {
  return (
    <div className="callask" role="alert">
      <p>{text}</p>
      <div className="callacts">{children}</div>
    </div>
  );
}

function Problem({ botId }: { botId: string }) {
  const { error, noVoice } = useCallSession();
  const fix = () => {
    calls.dismiss();
    if (noVoice) navigate({ name: "settings" });
    else calls.start(botId);
  };
  return (
    <Ask text={error ?? ""}>
      <button type="button" onClick={calls.dismiss}>
        Close
      </button>
      <button type="button" className="main" onClick={fix}>
        {noVoice ? "Open Settings" : "Try again"}
      </button>
    </Ask>
  );
}

function SecondCall({ s }: { s: BotState }) {
  const session = useCallSession();
  const { state } = useChitti();
  const verb = session.next?.callId ? "answer" : "call";
  const name = botName(s.bot);
  return (
    <Ask text={`You're on a call with ${nameOf(state, session.botId ?? "")}. End it and ${verb} ${name}?`}>
      <button type="button" onClick={calls.keepCall}>
        Stay
      </button>
      <button type="button" className="main" onClick={calls.takeNext}>
        End and {verb}
      </button>
    </Ask>
  );
}

function onKey(e: KeyboardEvent) {
  if (e.key === "Escape" && calls.get().panel !== "none") {
    e.preventDefault();
    return calls.show("none");
  }
  if (e.key.toLowerCase() !== "m" || e.ctrlKey || e.metaKey || e.altKey) return;
  if ((e.target as HTMLElement).closest("input, textarea, select, [contenteditable='true']")) return;
  e.preventDefault();
  calls.toggleMute();
}

export function CallCapsule({
  s,
  infoOpen,
  onInfo,
  detailsRef,
}: {
  s: BotState;
  infoOpen: boolean;
  onInfo: () => void;
  detailsRef: Ref<HTMLButtonElement>;
}) {
  const session = useCallSession();
  const { shell, content } = useGrowing();
  const name = botName(s.bot);
  const mine = session.botId === s.bot.id;
  const talking = mine && onCall(session);
  const problem = mine && session.phase === "error";
  const second = session.next?.botId === s.bot.id;
  const wide = talking && session.panel !== "none";
  const shape = second || problem ? " asking" : talking ? ` call${wide ? " open" : ""}` : "";
  useEffect(() => {
    if (talking && document.activeElement === document.body) shell.current?.focus({ preventScroll: true });
  }, [talking, shell]);
  return (
    <section
      ref={shell}
      className={`capsule${shape}`}
      style={{ ["--c" as string]: `var(--${s.bot.color})` }}
      tabIndex={-1}
      aria-label={talking ? `Call with ${name}` : name}
      onKeyDown={talking ? onKey : undefined}
    >
      <div className="capfit" ref={content}>
        <div className="caprow">
          <button
            ref={detailsRef}
            type="button"
            className="who"
            onClick={onInfo}
            aria-expanded={infoOpen}
            aria-label={`${name}: details`}
          >
            <CallFace bot={s.bot} resting={avatarFace(s)} active={mine} />
            {talking && !second ? null : (
              <span className="nm">
                <span className="ell">{name}</span>
                <ChevronRight className="i s" aria-hidden />
              </span>
            )}
          </button>
          {talking && !second ? <Sound s={s} /> : null}
        </div>
        {second ? <SecondCall s={s} /> : problem ? <Problem botId={s.bot.id} /> : talking ? <OnCall s={s} /> : null}
      </div>
    </section>
  );
}
