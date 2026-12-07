import { botName } from "@chitti/core/bots.logic";
import { type BotState, BrowserInput, HUMAN } from "@chitti/core/protocol";
import {
  FIT,
  fitSize,
  MAX_ZOOM,
  type Point,
  pagePoint,
  panBy,
  type Size,
  STEP_ZOOM,
  toggleZoom,
  viewerLine,
  type Zoom,
  zoomAt,
} from "@chitti/core/screen.logic";
import { summarize } from "@chitti/core/state.logic";
import type RFB from "@novnc/novnc";
import {
  ArrowLeft,
  ChevronDown,
  ClipboardPaste,
  CornerDownLeft,
  Hand,
  Keyboard,
  MessageCircle,
  Undo2,
  X,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useChitti } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { Bubble } from "../../ui/bubbles";
import { MacScreen } from "./MacScreen";
import {
  closeScreen,
  expand,
  giveBack,
  minimize,
  type ScreenView,
  screenResource,
  takeOver,
  useScreenView,
} from "./screenStore";
import { useBrowserStream } from "./useBrowserStream";
import "./viewer.css";

const ESCAPE = 0xff1b;
const TAP_SLOP = 8;
const DOUBLE_TAP_MS = 300;

function useClock(since: number | undefined) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!since) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [since]);
  if (!since) return "";
  const s = Math.max(0, Math.round((now - since) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function useBox(ref: React.RefObject<HTMLElement | null>) {
  const [box, setBox] = useState<Size>({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setBox({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return box;
}

function host(url: string | undefined) {
  if (!url) return "";
  try {
    const u = new URL(url);
    return `${u.host}${u.pathname === "/" ? "" : u.pathname}`;
  } catch {
    return url;
  }
}

export function ScreenOverlay({ phone, standalone = false }: { phone: boolean; standalone?: boolean }) {
  const view = useScreenView();
  const { state } = useChitti();
  if (!view) return null;
  const s = state.bots[view.botId];
  if (!s) return null;
  return <Viewer key={`${view.botId}:${view.screen}`} view={view} s={s} phone={phone} standalone={standalone} />;
}

function Viewer({
  view,
  s,
  phone,
  standalone,
}: {
  view: NonNullable<ScreenView>;
  s: BotState;
  phone: boolean;
  standalone: boolean;
}) {
  const { state } = useChitti();
  const bot = s.bot;
  const name = botName(bot);
  const resource = screenResource(bot.id, view.screen);
  const lease = state.leases[resource];
  const driving = lease?.holder === HUMAN;
  const since = driving ? state.takeOvers[resource]?.since : undefined;
  const held = useClock(since);
  const full = view.full || standalone;
  const [note, setNote] = useState<string | null>(null);
  const wasDriving = useRef(driving);
  useEffect(() => {
    if (wasDriving.current && !driving) setNote(`${name} has it again`);
    if (!wasDriving.current && driving) setNote(null);
    wasDriving.current = driving;
  }, [driving, name]);
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), 4000);
    return () => clearTimeout(t);
  }, [note]);
  const shown = view.error ?? note;
  const [ratio, setRatio] = useState(16 / 10);

  useEffect(() => {
    if (!full) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !driving) {
        e.preventDefault();
        if (standalone) closeScreen();
        else minimize();
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [full, driving, standalone]);

  const line = viewerLine(s, driving);
  const what = view.screen === "tab" ? `${name}'s browser` : "The Mac";
  const title = driving ? (view.screen === "tab" ? `You have ${name}'s browser` : "You have the Mac") : what;

  return (
    <div
      className={`viewer${full ? "" : " pip"}${driving ? " driving" : ""}${phone ? " onphone" : ""}`}
      data-theme="dark"
      style={{ "--ratio": ratio } as React.CSSProperties}
      role="dialog"
      aria-modal={full}
      aria-label={full ? title : `${what}, minimized`}
    >
      {view.screen === "tab" ? (
        <BrowserStage
          view={view}
          s={s}
          driving={driving}
          full={full}
          phone={phone}
          epoch={lease?.epoch}
          onRatio={setRatio}
        >
          {(stream) => (
            <Chrome
              s={s}
              view={view}
              phone={phone}
              standalone={standalone}
              driving={driving}
              title={title}
              line={driving ? `${line} · ${held}` : line}
              address={{
                title: stream.title,
                url: stream.url,
                tabs: stream.tabs,
                tab: stream.targetId,
                onTab: (targetId) => stream.input({ type: "tab", targetId }),
                onBack: () => stream.input({ type: "back" }),
              }}
              zoom={stream.zoomControl}
              keys={stream.keys}
              hint={
                phone
                  ? "Pinch to zoom · Take over to tap and type"
                  : "Pinch or ⌘ scroll to zoom · Take over to click and type"
              }
            />
          )}
        </BrowserStage>
      ) : (
        <DesktopStage driving={driving} full={full}>
          {(keys) => (
            <Chrome
              s={s}
              view={view}
              phone={phone}
              standalone={standalone}
              driving={driving}
              title={title}
              line={driving ? `${line} · ${held}` : line}
              keys={keys}
              hint={phone ? "Take over to tap and type" : "Take over to click and type"}
            />
          )}
        </DesktopStage>
      )}
      {full && shown ? (
        <output className="vnote" aria-live="polite">
          {shown}
        </output>
      ) : null}
      {full ? null : (
        <>
          <button type="button" className="vpip-open" onClick={expand} aria-label={`Open ${what} full screen`} />
          <span className="vpip-tag">
            {driving ? <i className="rec" /> : <Avatar bot={bot} status={summarize(s).status} size={18} dot={false} />}
            {driving ? "You have it" : name}
          </span>
          <button type="button" className="vpip-x press" onClick={closeScreen} aria-label={`Close ${what}`}>
            <X className="i s" />
          </button>
        </>
      )}
    </div>
  );
}

type Keys = { onKeys: () => void; onEsc: () => void; onEnter?: () => void; onPaste?: () => void };

function Chrome({
  s,
  view,
  phone,
  standalone,
  driving,
  title,
  line,
  address,
  zoom,
  keys,
  hint,
}: {
  s: BotState;
  view: NonNullable<ScreenView>;
  phone: boolean;
  standalone: boolean;
  driving: boolean;
  title: string;
  line: string;
  address?: {
    title: string;
    url: string;
    tabs: { id: string; url: string; title: string }[];
    tab: string | undefined;
    onTab: (id: string) => void;
    onBack: () => void;
  };
  zoom?: React.ReactNode;
  keys: Keys;
  hint: string;
}) {
  const name = botName(s.bot);
  const [tabsOpen, setTabsOpen] = useState(false);
  const leave = standalone ? closeScreen : minimize;
  return (
    <>
      <div className="vtop">
        <Bubble
          type="button"
          className="fab press"
          onClick={leave}
          aria-label={standalone ? "Close" : "Minimize to chat"}
          title={standalone ? "Close" : "Minimize (Esc)"}
        >
          {standalone ? <X className="i" /> : <ChevronDown className="i" />}
        </Bubble>
        <div className="vwho">
          {driving ? (
            <span className="rec" aria-hidden />
          ) : (
            <Avatar bot={s.bot} status={summarize(s).status} size={28} dot={false} />
          )}
          <div>
            <b>{title}</b>
            <span>{line}</span>
          </div>
        </div>
        <span className="grow" />
        {address && address.tabs.length > 1 ? (
          <div className="vtabs">
            <Bubble
              type="button"
              className="btn vpill press"
              aria-expanded={tabsOpen}
              aria-haspopup="menu"
              onClick={() => setTabsOpen((v) => !v)}
            >
              <span className="count tnum">{address.tabs.length}</span>
              Tabs
            </Bubble>
            {tabsOpen ? (
              <div className="vmenu" role="menu" aria-label={`${name}'s tabs`}>
                {address.tabs.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={t.id === address.tab}
                    disabled={!driving && t.id !== address.tab}
                    onClick={() => {
                      if (driving) address.onTab(t.id);
                      setTabsOpen(false);
                    }}
                  >
                    <b>{t.title || host(t.url)}</b>
                    <span>{host(t.url)}</span>
                  </button>
                ))}
                {driving ? null : <p>Take over to switch tabs.</p>}
              </div>
            ) : null}
          </div>
        ) : null}
        {standalone || phone ? null : (
          <Bubble type="button" className="fab press" onClick={closeScreen} aria-label="Close" title="Close">
            <X className="i" />
          </Bubble>
        )}
      </div>
      {address ? (
        <div className="vaddr">
          {driving ? (
            <button type="button" className="vback press" aria-label="Go back a page" onClick={address.onBack}>
              <ArrowLeft className="i s" />
            </button>
          ) : null}
          <b>{address.title || "Browser"}</b>
          <span>{host(address.url) || "Waiting for a page"}</span>
        </div>
      ) : null}
      {zoom}
      <div className="vbottom">
        {driving ? (
          <>
            <div className="vkeys">
              <Bubble type="button" className="btn press" onClick={keys.onKeys} aria-label="Keyboard">
                <Keyboard className="i s" />
                {phone ? null : "Type"}
              </Bubble>
              <Bubble type="button" className="btn press" onClick={keys.onEsc}>
                Esc
              </Bubble>
              {keys.onEnter ? (
                <Bubble type="button" className="btn press" onClick={keys.onEnter} aria-label="Enter">
                  <CornerDownLeft className="i s" />
                  {phone ? null : "Enter"}
                </Bubble>
              ) : null}
              {keys.onPaste ? (
                <Bubble type="button" className="btn press" onClick={keys.onPaste} aria-label="Paste">
                  <ClipboardPaste className="i s" />
                  {phone ? null : "Paste"}
                </Bubble>
              ) : null}
            </div>
            <Bubble type="button" className="btn pri vmain press" onClick={() => giveBack()}>
              <Undo2 className="i s" />
              Give back to {name}
            </Bubble>
          </>
        ) : (
          <>
            <p className="vhint">{hint}</p>
            <div className="vrow">
              {standalone ? null : (
                <Bubble type="button" className="fab press" onClick={minimize} aria-label="Back to the chat">
                  <MessageCircle className="i" />
                </Bubble>
              )}
              <Bubble
                type="button"
                className="btn pri vmain press"
                onClick={() => takeOver(s.bot.id, view.itemId, view.screen)}
              >
                <Hand className="i s" />
                Take over
              </Bubble>
            </div>
          </>
        )}
      </div>
    </>
  );
}

type StreamChrome = {
  title: string;
  url: string;
  targetId: string | undefined;
  tabs: { id: string; url: string; title: string }[];
  input: (event: BrowserInput) => void;
  zoomControl: React.ReactNode;
  keys: Keys;
};

function BrowserStage({
  view,
  s,
  driving,
  full,
  phone,
  epoch,
  onRatio,
  children,
}: {
  view: NonNullable<ScreenView>;
  s: BotState;
  driving: boolean;
  full: boolean;
  phone: boolean;
  epoch: number | undefined;
  onRatio: (ratio: number) => void;
  children: (stream: StreamChrome) => React.ReactNode;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const box = useBox(stageRef);
  const [zoom, setZoom] = useState<Zoom>(FIT);
  const sharp = zoom.scale > 1.25;
  const width = Math.min(1440, Math.round(innerWidth * Math.min(window.devicePixelRatio || 1, 2) * (sharp ? 2 : 1)));
  const stream = useBrowserStream(s.bot.id, width, true, driving ? epoch : undefined, view.openedAt);
  const keys = useRef<HTMLTextAreaElement>(null);
  const page: Size = stream.frame
    ? { width: stream.frame.width, height: stream.frame.height }
    : { width: 0, height: 0 };
  const fit = fitSize(page, box);
  const shownZoom = full ? zoom : FIT;
  const pointers = useRef(new Map<number, Point>());
  const gesture = useRef<{
    moved: boolean;
    start: Point;
    last: Point;
    pinch: { distance: number; zoom: Zoom; mid: Point } | null;
  } | null>(null);
  const lastTap = useRef(0);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  useEffect(() => {
    if (!full) setZoom(FIT);
  }, [full]);
  useEffect(() => {
    if (page.width && page.height) onRatio(page.width / page.height);
  }, [page.width, page.height, onRatio]);

  const local = (e: { clientX: number; clientY: number }): Point => {
    const rect = stageRef.current?.getBoundingClientRect();
    return rect ? { x: e.clientX - rect.left, y: e.clientY - rect.top } : { x: 0, y: 0 };
  };
  const scrollPage = (at: Point, dx: number, dy: number) => {
    const p = pagePoint(at, zoomRef.current, page, box);
    if (!p) return;
    const clamp = (d: number) => Math.max(-3000, Math.min(3000, Math.round(d)));
    stream.input({ type: "scroll", ...p, deltaX: clamp(dx), deltaY: clamp(dy) });
  };

  useEffect(() => {
    const el = stageRef.current;
    if (!el || !full) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const at = local(e);
      const current = zoomRef.current;
      if (e.ctrlKey || e.metaKey) {
        setZoom(zoomAt(current, current.scale * Math.exp(-e.deltaY * 0.01), at, page, box));
        return;
      }
      if (current.scale > 1) {
        const next = panBy(current, -e.deltaX, -e.deltaY, page, box);
        if (next.x !== current.x || next.y !== current.y || !driving) {
          setZoom(next);
          return;
        }
      }
      if (driving) scrollPage(at, e.deltaX, e.deltaY);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  });

  const onPointerDown = (e: React.PointerEvent) => {
    if (!full || (e.target as HTMLElement).closest("button")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const at = local(e);
    pointers.current.set(e.pointerId, at);
    if (pointers.current.size === 1) gesture.current = { moved: false, start: at, last: at, pinch: null };
    if (pointers.current.size === 2 && gesture.current) {
      const [a, b] = [...pointers.current.values()] as [Point, Point];
      gesture.current.moved = true;
      gesture.current.pinch = {
        distance: Math.hypot(a.x - b.x, a.y - b.y) || 1,
        zoom: zoomRef.current,
        mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      };
    }
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const g = gesture.current;
    if (!g || !pointers.current.has(e.pointerId)) return;
    const at = local(e);
    pointers.current.set(e.pointerId, at);
    if (g.pinch && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()] as [Point, Point];
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const scale = (g.pinch.zoom.scale * Math.hypot(a.x - b.x, a.y - b.y)) / g.pinch.distance;
      const zoomed = zoomAt(g.pinch.zoom, scale, g.pinch.mid, page, box);
      setZoom(panBy(zoomed, mid.x - g.pinch.mid.x, mid.y - g.pinch.mid.y, page, box));
      return;
    }
    const dx = at.x - g.last.x;
    const dy = at.y - g.last.y;
    if (!g.moved && Math.hypot(at.x - g.start.x, at.y - g.start.y) > TAP_SLOP) g.moved = true;
    g.last = at;
    if (!g.moved) return;
    const current = zoomRef.current;
    if (current.scale > 1) {
      const next = panBy(current, dx, dy, page, box);
      if (next.x !== current.x || next.y !== current.y || !driving) {
        setZoom(next);
        return;
      }
    }
    if (driving && e.pointerType !== "mouse") scrollPage(at, -dx * 2, -dy * 2);
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const g = gesture.current;
    pointers.current.delete(e.pointerId);
    if (pointers.current.size > 0) return;
    gesture.current = null;
    if (!g || g.moved || !full) return;
    const at = local(e);
    if (driving) {
      const p = pagePoint(at, zoomRef.current, page, box);
      if (p) stream.input({ type: "click", ...p });
      if (!phone) keys.current?.focus();
      return;
    }
    const now = performance.now();
    if (now - lastTap.current < DOUBLE_TAP_MS) {
      lastTap.current = 0;
      setZoom(toggleZoom(zoomRef.current, at, page, box));
    } else lastTap.current = now;
  };

  const tab = stream.tabs.find((t) => t.id === stream.frame?.targetId);
  const zoomControl = (
    <fieldset className="vzoom" aria-label="Zoom">
      <button type="button" aria-pressed={zoom.scale === 1} onClick={() => setZoom(FIT)}>
        Fit
      </button>
      <button
        type="button"
        aria-pressed={zoom.scale > 1}
        onClick={() =>
          setZoom(
            zoom.scale >= STEP_ZOOM
              ? zoomAt(zoom, Math.min(MAX_ZOOM, zoom.scale + 1), { x: box.width / 2, y: box.height / 2 }, page, box)
              : zoomAt(zoom, STEP_ZOOM, { x: box.width / 2, y: box.height / 2 }, page, box),
          )
        }
      >
        {zoom.scale > 1 ? `${Math.round(zoom.scale * 10) / 10}×` : "2×"}
      </button>
    </fieldset>
  );

  return (
    <>
      <div
        className="vstage"
        ref={(el) => {
          stageRef.current = el;
          stream.ref.current = el;
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        {stream.frame && fit.width ? (
          <div
            className={`vpage${shownZoom.scale > 1 ? " zoomed" : ""}`}
            style={{
              width: fit.width,
              height: fit.height,
              transform: `translate(${shownZoom.x}px, ${shownZoom.y}px) scale(${shownZoom.scale})`,
            }}
          >
            <img
              ref={stream.image}
              onLoad={stream.frameLoaded}
              src={`data:image/jpeg;base64,${stream.frame.data}`}
              alt={`${botName(s.bot)}'s browser: ${stream.frame.title || stream.frame.url}`}
              draggable={false}
            />
            <span className="live">
              <i />
              Live
            </span>
          </div>
        ) : (
          <p className="vwait">{stream.message}</p>
        )}
      </div>
      {full
        ? children({
            title: tab?.title || stream.frame?.title || "",
            url: tab?.url ?? stream.frame?.url ?? "",
            targetId: stream.frame?.targetId,
            tabs: stream.tabs,
            input: stream.input,
            zoomControl,
            keys: {
              onKeys: () => keys.current?.focus(),
              onEsc: () => stream.input({ type: "key", key: "Escape" }),
              onEnter: () => stream.input({ type: "key", key: "Enter" }),
            },
          })
        : null}
      <textarea
        ref={keys}
        className="keytrap"
        aria-label="Type in the browser"
        autoCapitalize="off"
        autoCorrect="off"
        disabled={!driving || !full}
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
    </>
  );
}

function DesktopStage({
  driving,
  full,
  children,
}: {
  driving: boolean;
  full: boolean;
  children: (keys: Keys) => React.ReactNode;
}) {
  const rfb = useRef<RFB | null>(null);
  const keys = useRef<HTMLTextAreaElement>(null);
  return (
    <>
      <div className="vstage">
        <MacScreen control={driving && full} handle={rfb} />
      </div>
      {full
        ? children({
            onKeys: () => keys.current?.focus(),
            onEsc: () => rfb.current?.sendKey(ESCAPE, "Escape"),
            onEnter: () => rfb.current?.sendKey(0xff0d, "Enter"),
            onPaste: async () => {
              const text = await navigator.clipboard.readText().catch(() => "");
              if (text) rfb.current?.clipboardPasteFrom(text);
            },
          })
        : null}
      <textarea
        ref={keys}
        className="keytrap"
        aria-label="Type on the Mac"
        autoCapitalize="off"
        autoCorrect="off"
        disabled={!driving || !full}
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
    </>
  );
}
