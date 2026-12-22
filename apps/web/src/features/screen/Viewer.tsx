import { avatarFace } from "@chitti/core/avatar.logic";
import { botName } from "@chitti/core/bots.logic";
import type { BrowserHold } from "@chitti/core/browserViewer.logic";
import { type BotState, BrowserInput, HUMAN, type PageDialog } from "@chitti/core/protocol";
import {
  addressOf,
  DIALOG_CHOICES,
  FIT,
  fitSize,
  type Point,
  pagePoint,
  type Size,
  viewerLine,
  viewerNeed,
  type Zoom,
} from "@chitti/core/screen.logic";
import type RFB from "@novnc/novnc";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ClipboardPaste,
  CornerDownLeft,
  Hand,
  Keyboard,
  MessageCircle,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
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
import { useBox, useViewerZoom } from "./useViewerZoom";
import "./viewer.css";

const ESCAPE = 0xff1b;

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
  const takeover = state.takeOvers[resource];
  const driving =
    lease?.holder === HUMAN &&
    (view.screen === "desktop" || (!!takeover && view.control?.takeoverSeq === takeover.seq));
  const [readyClaim, setReadyClaim] = useState<string>();
  const pending = driving && view.screen === "tab" && readyClaim !== view.control?.claimId;
  const since = driving ? state.takeOvers[resource]?.since : undefined;
  const held = useClock(since);
  const full = view.full || standalone;
  const [note, setNote] = useState<string | null>(null);
  const wasDriving = useRef(driving);
  useEffect(() => {
    if (wasDriving.current && !driving && lease?.holder !== HUMAN) setNote(`${name} has it again`);
    if (!wasDriving.current && driving) setNote(null);
    wasDriving.current = driving;
  }, [driving, name, lease?.holder]);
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
  const title = pending
    ? "Connecting to the browser…"
    : driving
      ? view.screen === "tab"
        ? `You have ${name}'s browser`
        : "You have the Mac"
      : what;

  const hint = phone
    ? "Pinch to zoom · Take over to tap and type"
    : "Pinch or ⌘ scroll to zoom · Take over to click and type";

  return (
    <div
      className={`viewer${full ? "" : " pip"}${pending ? " connecting" : driving ? " driving" : ""}${phone ? " onphone" : ""}`}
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
          driving={driving && !pending}
          onReady={setReadyClaim}
          full={full}
          phone={phone}
          hold={driving ? view.control : undefined}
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
                onGo: (typed) => stream.input({ type: "goto", url: addressOf(typed) }),
              }}
              zoom={stream.zoomControl}
              keys={stream.keys}
              hint={hint}
            />
          )}
        </BrowserStage>
      ) : (
        <DesktopStage driving={driving} full={full}>
          {(keys, zoomControl) => (
            <Chrome
              s={s}
              view={view}
              phone={phone}
              standalone={standalone}
              driving={driving}
              title={title}
              line={driving ? `${line} · ${held}` : line}
              keys={keys}
              zoom={zoomControl}
              hint={hint}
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
            {driving ? <i className="rec" /> : <Avatar bot={bot} face={avatarFace(s)} size={18} dot={false} />}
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

type Keys = { onKeys?: () => void; onEsc: () => void; onEnter?: () => void; onPaste?: () => void };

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
    onGo: (typed: string) => void;
  };
  zoom?: React.ReactNode;
  keys: Keys;
  hint: string;
}) {
  const name = botName(s.bot);
  const need = viewerNeed(s);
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
            <Avatar bot={s.bot} face={avatarFace(s)} size={28} dot={false} />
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
          {driving ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                const field = event.currentTarget.elements.namedItem("address") as HTMLInputElement;
                if (!field.value.trim()) return;
                address.onGo(field.value);
                field.blur();
              }}
            >
              <input
                key={address.url}
                name="address"
                aria-label="Address"
                defaultValue={address.url === "about:blank" ? "" : address.url}
                placeholder="Search or type an address"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="go"
                onFocus={(event) => event.currentTarget.select()}
              />
            </form>
          ) : (
            <>
              <b>{address.title || "Browser"}</b>
              <span>{host(address.url) || "Waiting for a page"}</span>
            </>
          )}
        </div>
      ) : null}
      {zoom}
      {need ? <p className="vneed">{need}</p> : null}
      <div className="vbottom">
        {driving ? (
          <>
            <div className="vkeys" role="toolbar" aria-label="Keys" onMouseDown={(event) => event.preventDefault()}>
              {keys.onKeys ? (
                <Bubble type="button" className="btn press" onClick={keys.onKeys} aria-label="Keyboard">
                  <Keyboard className="i s" />
                  {phone ? null : "Type"}
                </Bubble>
              ) : null}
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
            <Bubble
              type="button"
              className="btn pri vmain press"
              aria-label={`I'm done, give it back to ${name}`}
              onClick={() => giveBack(false, view)}
            >
              <Check className="i s" />
              I'm done
            </Bubble>
            {address ? (
              <Bubble type="button" className="btn vstuck press" onClick={() => giveBack(false, view, "stuck")}>
                I'm stuck
              </Bubble>
            ) : null}
          </>
        ) : (
          <>
            {need ? null : <p className="vhint">{hint}</p>}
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
  hold,
  onReady,
  onRatio,
  children,
}: {
  view: NonNullable<ScreenView>;
  s: BotState;
  driving: boolean;
  full: boolean;
  phone: boolean;
  hold: BrowserHold | undefined;
  onReady: (claimId?: string) => void;
  onRatio: (ratio: number) => void;
  children: (stream: StreamChrome) => React.ReactNode;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const box = useBox(stageRef);
  const [zoom, setZoom] = useState<Zoom>(FIT);
  const keys = useRef<HTMLTextAreaElement>(null);
  const touching = useRef(phone);
  const stream = useBrowserStream(s.bot.id, 1440, true, hold, view.openedAt, onReady, (open) => {
    if (!touching.current) return;
    if (open) keys.current?.focus({ preventScroll: true });
    else keys.current?.blur();
  });
  const page: Size = stream.frame
    ? { width: stream.frame.width, height: stream.frame.height }
    : { width: 0, height: 0 };
  const fit = fitSize(page, box);
  useEffect(() => {
    if (page.width && page.height) onRatio(page.width / page.height);
  }, [page.width, page.height, onRatio]);

  const { shownZoom, zoomControl, pointerEvents } = useViewerZoom({
    stageRef,
    page,
    box,
    zoom,
    setZoom,
    full,
    driving,
    gestureKey: stream.frame?.viewId,
    onHover: (point: Point) => {
      const p = pagePoint(point, zoom, page, box);
      if (p) stream.input({ type: "hover", ...p });
    },
    onTap: (point: Point, pointerType) => {
      const p = pagePoint(point, zoom, page, box);
      if (p) stream.input({ type: "click", ...p });
      touching.current = pointerType !== "mouse";
      if (!touching.current) keys.current?.focus({ preventScroll: true });
    },
    onScroll: (p, dx, dy) => {
      if (!p) return;
      const clamp = (d: number) => Math.max(-3000, Math.min(3000, Math.round(d)));
      stream.input({ type: "scroll", ...p, deltaX: clamp(dx), deltaY: clamp(dy) });
    },
  });

  const tab = stream.tabs.find((t) => t.id === stream.frame?.targetId);
  return (
    <>
      <div
        className="vstage"
        ref={(el) => {
          stageRef.current = el;
          stream.ref.current = el;
        }}
        {...pointerEvents}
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
              onError={stream.frameFailed}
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
          <p className="vwait">{stream.dialog ? null : stream.message}</p>
        )}
        {stream.dialog && full ? (
          <DialogCard key={stream.dialog.id} dialog={stream.dialog} driving={hold !== undefined} input={stream.input} />
        ) : null}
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
          if ((e.nativeEvent as InputEvent).isComposing) return;
          if (el.value) stream.input({ type: "text", text: el.value });
          el.value = "";
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
            e.preventDefault();
            stream.input({ type: "selectAll" });
            return;
          }
          const key = BrowserInput.safeParse({ type: "key", key: e.key });
          if (!key.success) return;
          e.preventDefault();
          stream.input(key.data);
        }}
      />
    </>
  );
}

function DialogCard({
  dialog,
  driving,
  input,
}: {
  dialog: PageDialog;
  driving: boolean;
  input: (event: BrowserInput) => void;
}) {
  const choices = DIALOG_CHOICES[dialog.kind];
  const [text, setText] = useState(dialog.value ?? "");
  const answer = (accept: boolean) =>
    input({ type: "dialog", id: dialog.id, accept, ...(dialog.kind === "prompt" ? { text } : {}) });
  return (
    <form
      className="vdialog"
      aria-label={choices.title}
      onPointerDown={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      onSubmit={(event) => {
        event.preventDefault();
        answer(true);
      }}
    >
      <b>{choices.title}</b>
      {dialog.message ? <p>{dialog.message}</p> : null}
      {dialog.kind === "prompt" ? (
        <input
          aria-label="Your answer"
          value={text}
          disabled={!driving}
          onChange={(event) => setText(event.target.value)}
        />
      ) : null}
      {driving ? (
        <div className="acts">
          {choices.dismiss ? (
            <Bubble type="button" className="btn press" onClick={() => answer(false)}>
              {choices.dismiss}
            </Bubble>
          ) : null}
          <Bubble type="submit" className="btn pri press">
            {choices.accept}
          </Bubble>
        </div>
      ) : (
        <span>Take over to answer it.</span>
      )}
    </form>
  );
}

function DesktopStage({
  driving,
  full,
  children,
}: {
  driving: boolean;
  full: boolean;
  children: (keys: Keys, zoomControl: React.ReactNode) => React.ReactNode;
}) {
  const rfb = useRef<RFB | null>(null);
  const keys = useRef<HTMLTextAreaElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const box = useBox(stageRef);
  const [page, setPage] = useState<Size>({ width: 0, height: 0 });
  const [zoom, setZoom] = useState<Zoom>(FIT);
  const { shownZoom, zoomControl, pointerEvents } = useViewerZoom({
    stageRef,
    page,
    box,
    zoom,
    setZoom,
    full,
    driving,
  });

  return (
    <>
      <div className="vstage" {...pointerEvents}>
        <MacScreen control={driving && full} handle={rfb} viewport={stageRef} onSize={setPage} zoom={shownZoom} />
      </div>
      {full
        ? children(
            {
              onKeys: () => keys.current?.focus(),
              onEsc: () => rfb.current?.sendKey(ESCAPE, "Escape"),
              onEnter: () => rfb.current?.sendKey(0xff0d, "Enter"),
              onPaste: async () => {
                const text = await navigator.clipboard.readText().catch(() => "");
                if (text) rfb.current?.clipboardPasteFrom(text);
              },
            },
            zoomControl,
          )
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
