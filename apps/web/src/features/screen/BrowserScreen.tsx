import { botName } from "@chitti/core/bots.logic";
import { type Bot, BrowserInput, browserResource, HUMAN } from "@chitti/core/protocol";
import type { BotSummary } from "@chitti/core/state.logic";
import { ArrowLeft, Hand, Keyboard, Undo2, X, ZoomIn, ZoomOut } from "lucide-react";
import { useRef, useState } from "react";
import { useChitti } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { Bubble } from "../../ui/bubbles";
import { closeWatch, giveBack, type ScreenView, takeOver } from "./screenStore";
import { useBrowserStream } from "./useBrowserStream";
import "./browser.css";

export function BrowserScreen({
  view,
  bot,
  status,
  phone,
  held,
}: {
  view: NonNullable<ScreenView>;
  bot: Bot;
  status: BotSummary["status"];
  phone: boolean;
  held: string;
}) {
  const { state } = useChitti();
  const lease = state.leases[browserResource(bot.id)];
  const control = view.mode === "take" && lease?.holder === HUMAN;
  const [zoom, setZoom] = useState(1);
  const width = Math.min(1440, Math.round(innerWidth * Math.min(window.devicePixelRatio || 1, 2) * zoom));
  const stream = useBrowserStream(bot.id, width, true, control ? lease.epoch : undefined, view.openedAt);
  const tab = stream.tabs.find((t) => t.id === stream.frame?.targetId);
  const keys = useRef<HTMLTextAreaElement>(null);
  const touchY = useRef<number | null>(null);
  const point = (clientX: number, clientY: number) => {
    const rect = stream.image.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)),
    };
  };
  const wheel = (delta: number) => Math.max(-3000, Math.min(3000, delta));
  const give = (
    <Bubble type="button" className="btn give press" onClick={() => giveBack()}>
      <Undo2 className="i s" />
      Give back to {botName(bot)}
    </Bubble>
  );

  const take = (
    <Bubble type="button" className="btn give press" onClick={() => takeOver(bot.id, view.itemId, "tab")}>
      <Hand className="i s" />
      Take over
    </Bubble>
  );

  return (
    <div
      className={`take browser-view${zoom > 1 ? " zoomed" : ""}`}
      role="dialog"
      aria-label={control ? `You have ${botName(bot)}'s browser` : `${botName(bot)}'s browser`}
    >
      <div className="tbar">
        {control ? <span className="rec" /> : <Avatar bot={bot} status={status} size={28} dot={false} />}
        <b>{control ? `You have ${botName(bot)}'s browser` : `${botName(bot)}'s browser`}</b>
        <span className="meta">
          {control
            ? `${botName(bot)} is paused · ${held}`
            : phone
              ? "it keeps working"
              : "it keeps working while you watch"}
        </span>
        <span className="grow" />
        {phone ? (
          <button
            type="button"
            className="btn ico press"
            onClick={() => (control ? giveBack(true) : closeWatch())}
            aria-label={control ? "Cancel" : "Close"}
          >
            <X className="i" />
          </button>
        ) : (
          <>
            <Bubble type="button" className="btn press" onClick={() => (control ? giveBack(true) : closeWatch())}>
              {control ? "Cancel" : "Close"}
            </Bubble>
            {control ? give : take}
          </>
        )}
      </div>
      <div className="where">
        <button
          type="button"
          className="btn ico press"
          aria-label="Go back"
          disabled={!control}
          onClick={() => stream.input({ type: "back" })}
        >
          <ArrowLeft className="i s" />
        </button>
        <div className="addr">
          <b>{tab?.title || stream.frame?.title || "Browser"}</b>
          <span>{tab?.url ?? stream.frame?.url ?? "Waiting for a page"}</span>
        </div>
        {stream.tabs.length > 1 ? (
          <select
            aria-label="Browser tab"
            value={stream.frame?.targetId ?? ""}
            onChange={(e) => stream.input({ type: "tab", targetId: e.target.value })}
          >
            {stream.tabs.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title || t.url}
              </option>
            ))}
          </select>
        ) : null}
        <button
          type="button"
          className="btn ico press"
          aria-label={zoom > 1 ? "Fit the page" : "Zoom in"}
          onClick={() => setZoom(zoom > 1 ? 1 : 2)}
        >
          {zoom > 1 ? <ZoomOut className="i s" /> : <ZoomIn className="i s" />}
        </button>
      </div>
      <div
        className="stagein"
        ref={(el) => {
          stream.ref.current = el;
        }}
      >
        {stream.frame ? (
          <button
            type="button"
            className={`livepage${control ? " driving" : ""}`}
            aria-label={control ? "Browser page, click to drive" : "Browser page"}
            aria-disabled={!control}
            onClick={(e) => {
              if (!control) return;
              stream.input({ type: "click", ...point(e.clientX, e.clientY) });
              if (!phone) keys.current?.focus();
            }}
            onWheel={(e) => {
              if (control)
                stream.input({
                  type: "scroll",
                  ...point(e.clientX, e.clientY),
                  deltaX: wheel(e.deltaX),
                  deltaY: wheel(e.deltaY),
                });
            }}
            onTouchStart={(e) => {
              touchY.current = e.touches[0]?.clientY ?? null;
            }}
            onTouchMove={(e) => {
              const touch = e.touches[0];
              if (!control || !touch || touchY.current === null || zoom > 1) return;
              stream.input({
                type: "scroll",
                ...point(touch.clientX, touch.clientY),
                deltaX: 0,
                deltaY: wheel((touchY.current - touch.clientY) * 2),
              });
              touchY.current = touch.clientY;
            }}
          >
            <img
              ref={stream.image}
              onLoad={stream.frameLoaded}
              src={`data:image/jpeg;base64,${stream.frame.data}`}
              alt={`${botName(bot)}'s browser: ${stream.frame.title || stream.frame.url}`}
              style={{ aspectRatio: `${stream.frame.width} / ${stream.frame.height}` }}
              draggable={false}
            />
          </button>
        ) : (
          <p className="wait">{stream.message}</p>
        )}
      </div>
      <div className="tfoot">
        {control && phone ? (
          <>
            <div className="keys">
              <Bubble type="button" className="btn press" onClick={() => keys.current?.focus()}>
                <Keyboard className="i s" />
                Keys
              </Bubble>
              <Bubble type="button" className="btn press" onClick={() => stream.input({ type: "key", key: "Escape" })}>
                Esc
              </Bubble>
              <Bubble type="button" className="btn press" onClick={() => stream.input({ type: "key", key: "Enter" })}>
                Enter
              </Bubble>
            </div>
            {give}
          </>
        ) : control ? (
          <span>Click into the page to drive, type on your keyboard, then give it back.</span>
        ) : phone ? (
          take
        ) : (
          <span>Live</span>
        )}
        <textarea
          ref={keys}
          className="keytrap"
          aria-label="Type in the browser"
          autoCapitalize="off"
          autoCorrect="off"
          disabled={!control}
          onInput={(e) => {
            const el = e.currentTarget;
            if (el.value) stream.input({ type: "text", text: el.value });
            el.value = "";
          }}
          onKeyDown={(e) => {
            const key = BrowserInput.safeParse({ type: "key", key: e.key });
            if (!key.success) return;
            e.preventDefault();
            stream.input(key.data);
          }}
        />
      </div>
    </div>
  );
}
