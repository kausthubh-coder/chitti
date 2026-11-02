import { botName } from "@chitti/core/bots.logic";
import { APPS } from "@chitti/core/protocol";
import { summarize } from "@chitti/core/state.logic";
import type RFB from "@novnc/novnc";
import { ClipboardPaste, Hand, Keyboard, Undo2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useChitti } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { Bubble } from "../../ui/bubbles";
import { BrowserScreen } from "./BrowserScreen";
import { MacScreen } from "./MacScreen";
import { closeWatch, giveBack, takeOver, useScreenView } from "./screenStore";

const ESCAPE = 0xff1b;

function clock(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function useClock(since: number) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return clock(now - since);
}

export function ScreenOverlay({ phone }: { phone: boolean }) {
  const view = useScreenView();
  const { state } = useChitti();
  const rfb = useRef<RFB | null>(null);
  const keys = useRef<HTMLTextAreaElement>(null);
  const held = useClock(view?.since ?? Date.now());
  useEffect(() => {
    if (!view) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && view.mode === "watch") closeWatch();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [view]);
  if (!view) return null;
  const s = state.bots[view.botId];
  if (!s) return null;
  const bot = s.bot;
  const status = summarize(s).status;
  if (view.screen === "tab") return <BrowserScreen view={view} bot={bot} status={status} phone={phone} held={held} />;

  if (view.mode === "watch")
    return (
      <div className="take" role="dialog" aria-label={`${botName(bot)}'s screen`}>
        <div className="tbar">
          <Avatar bot={bot} status={status} size={28} dot={false} />
          <b>{botName(bot)}'s screen</b>
          <span className="meta">
            {phone ? "it keeps working" : "the Mac's screen · it keeps working while you watch"}
          </span>
          <span className="grow" />
          <Bubble type="button" className="btn press" onClick={closeWatch}>
            Close
          </Bubble>
          <Bubble type="button" className="btn give press" onClick={() => takeOver(bot.id, null, "desktop")}>
            <Hand className="i s" />
            Take over
          </Bubble>
        </div>
        <div className="stagein">
          <MacScreen control={false} handle={rfb} />
        </div>
        <div className="tfoot">Live</div>
      </div>
    );

  const others = Object.values(state.bots).filter((b) => b.bot.id !== bot.id && b.turn);
  const give = (
    <Bubble type="button" className="btn give press" onClick={() => giveBack()}>
      <Undo2 className="i s" />
      Give back to {botName(bot)}
    </Bubble>
  );
  if (phone)
    return (
      <div className="take" role="dialog" aria-label="You have the Mac">
        <div className="tbar">
          <span className="rec" />
          <b>You have the Mac</b>
          <span className="meta">
            {botName(bot)} is paused · {held}
          </span>
          <span className="grow" />
          <button
            type="button"
            className="btn ico"
            onClick={() => giveBack(true)}
            aria-label="Cancel"
            style={{ width: 44, height: 44 }}
          >
            <X className="i" />
          </button>
        </div>
        <div className="stagein">
          <MacScreen control handle={rfb} />
        </div>
        <div className="tfoot">
          <div className="keys">
            <Bubble type="button" className="btn" onClick={() => keys.current?.focus()}>
              <Keyboard className="i s" />
              Keys
            </Bubble>
            <Bubble type="button" className="btn" onClick={() => rfb.current?.sendKey(ESCAPE, "Escape")}>
              Esc
            </Bubble>
            <Bubble
              type="button"
              className="btn"
              onClick={async () => {
                const text = await navigator.clipboard.readText().catch(() => "");
                if (text) rfb.current?.clipboardPasteFrom(text);
              }}
            >
              <ClipboardPaste className="i s" />
              Paste
            </Bubble>
          </div>
          <textarea
            ref={keys}
            className="keytrap"
            aria-label="Type on the Mac"
            autoCapitalize="off"
            autoCorrect="off"
            onInput={(e) => {
              const el = e.currentTarget;
              for (const ch of el.value) rfb.current?.sendKey(ch.codePointAt(0)!, null);
              el.value = "";
            }}
            onKeyDown={(e) => {
              if (e.key === "Backspace") rfb.current?.sendKey(0xff08, "Backspace");
              if (e.key === "Enter") {
                e.preventDefault();
                rfb.current?.sendKey(0xff0d, "Enter");
              }
            }}
          />
          {give}
        </div>
      </div>
    );

  return (
    <div className="take" role="dialog" aria-label="You have the Mac">
      <div className="tbar">
        <span className="rec" />
        <b>You have the Mac</b>
        <span className="meta">
          {botName(bot)} is paused · {held}
        </span>
        <span className="grow" />
        <Bubble type="button" className="btn press" onClick={() => giveBack(true)}>
          Cancel
        </Bubble>
        {give}
      </div>
      <div className="stagein">
        <MacScreen control handle={rfb} />
      </div>
      <div className="tfoot">
        {others.map((o) => (
          <span key={o.bot.id} className="lrow">
            <Avatar bot={o.bot} status="work" size={18} />
            {botName(o.bot)}{" "}
            {state.leases[APPS]?.holder === o.bot.id ? "waits while you drive" : "keeps working in its own Chrome"}
          </span>
        ))}
        {!others.length ? <span>Click into the screen to drive. Give it back when you're done.</span> : null}
      </div>
    </div>
  );
}
