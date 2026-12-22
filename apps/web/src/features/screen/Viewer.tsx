import { avatarFace } from "@chitti/core/avatar.logic";
import { botName } from "@chitti/core/bots.logic";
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
import { ArrowLeft, ChevronDown, ChevronLeft, Maximize2, Minimize2, X } from "lucide-react";
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from "react";
import { useChitti } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { Buttons } from "../chat/Card";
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
const TAB = 0xff09;
const RETURN = 0xff0d;
const BACKSPACE = 0xff08;

function host(url: string | undefined) {
  if (!url) return "";
  try {
    const u = new URL(url);
    return `${u.host}${u.pathname === "/" ? "" : u.pathname}`;
  } catch {
    return url;
  }
}

type ScreenProps = { view: NonNullable<ScreenView>; s: BotState; phone: boolean; standalone: boolean };

export function ScreenOverlay({ phone, standalone = false }: { phone: boolean; standalone?: boolean }) {
  const view = useScreenView();
  const { state } = useChitti();
  const s = view && state.bots[view.botId];
  if (!s) return null;
  const Screen = view.screen === "tab" ? BrowserScreen : DesktopScreen;
  return (
    <Screen
      key={`${view.botId}:${view.screen}:${view.itemId}`}
      view={view}
      s={s}
      phone={phone}
      standalone={standalone}
    />
  );
}

function useHolding({ view, s, phone, standalone }: ScreenProps) {
  const { state } = useChitti();
  const resource = screenResource(s.bot.id, view.screen);
  const mine = state.leases[resource]?.holder === HUMAN;
  const takeover = state.takeOvers[resource];
  const driving = mine && (view.screen === "desktop" || (!!takeover && view.control?.takeoverSeq === takeover.seq));
  return { driving, mine, full: view.full || standalone || !phone };
}

type Tab = { id: string; url: string; title: string };

function Shell({
  view,
  s,
  phone,
  standalone,
  sub,
  pending = false,
  ratio,
  tabs = [],
  tab,
  onTab,
  zoomed,
  onZoom,
  address,
  keys,
  children,
}: ScreenProps & {
  sub: string;
  pending?: boolean;
  ratio?: number;
  tabs?: Tab[];
  tab?: string;
  onTab?: (id: string) => void;
  zoomed: boolean;
  onZoom: () => void;
  address?: ReactNode;
  keys: [string, () => void][];
  children: ReactNode;
}) {
  const { driving, mine, full } = useHolding({ view, s, phone, standalone });
  const [wide, setWide] = useState(false);
  const [tabsOpen, setTabsOpen] = useState(false);
  const [again, setAgain] = useState(false);
  const wasDriving = useRef(driving);
  useEffect(() => {
    if (wasDriving.current !== driving) setAgain(!driving && !mine);
    wasDriving.current = driving;
  }, [driving, mine]);
  useEffect(() => {
    if (!again) return;
    const timer = setTimeout(() => setAgain(false), 4000);
    return () => clearTimeout(timer);
  }, [again]);
  useEffect(() => {
    if (!full || driving) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (e.target instanceof Element && e.target.closest("textarea,input,dialog")) return;
      e.preventDefault();
      if (phone && !standalone) minimize();
      else closeScreen();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [full, driving, phone, standalone]);
  const name = botName(s.bot);
  const canSwitch = tabs.some(({ id }) => id !== tab);
  const what = view.screen === "tab" ? `${name}'s browser` : "The Mac";
  const face = <Avatar bot={s.bot} face={avatarFace(s)} size={24} />;
  const title = (
    <>
      <b>{pending ? "Connecting" : driving ? "You have the screen" : name}</b>
      <small className="ell">{driving ? `${name} is waiting` : again ? "has the screen again" : sub}</small>
    </>
  );
  const need = viewerNeed(s);
  const Size = (phone ? zoomed : wide) ? Minimize2 : Maximize2;
  const size = (
    <button
      type="button"
      className="rb"
      onClick={phone ? onZoom : () => setWide(!wide)}
      aria-label={phone ? (zoomed ? "Show all of it" : "Zoom in") : wide ? "Show the chat" : "Fill the window"}
    >
      <Size className="i" />
    </button>
  );
  if (!full)
    return (
      <div
        className={`viewer pip${driving ? " driving" : ""}`}
        data-theme="dark"
        style={{ "--ratio": ratio } as CSSProperties}
        role="dialog"
        aria-label={`${what}, minimized`}
      >
        {children}
        <button type="button" className="vpip-open" onClick={expand} aria-label={`Open ${what} full screen`} />
        <button type="button" className="rb vpip-x" onClick={closeScreen} aria-label={`Close ${what}`}>
          <X className="i s" />
        </button>
      </div>
    );
  return (
    <div
      className={`viewer${pending ? " connecting" : driving ? " driving" : ""}${wide ? " wide" : ""}`}
      data-theme="dark"
      role="dialog"
      aria-modal={phone}
      aria-label={driving ? "You have the screen" : what}
    >
      <header className="cvh">
        {phone ? (
          <button
            type="button"
            className="rb"
            onClick={standalone ? closeScreen : minimize}
            aria-label={standalone ? "Close" : "Back to the chat"}
          >
            <ChevronLeft className="i" />
          </button>
        ) : (
          size
        )}
        {canSwitch ? (
          <div className="vtitle">
            <button type="button" aria-haspopup="menu" aria-expanded={tabsOpen} onClick={() => setTabsOpen(!tabsOpen)}>
              {title}
            </button>
            <span>
              {tabs.length} {tabs.length === 1 ? "tab" : "tabs"}
              <ChevronDown className="i s" aria-hidden />
            </span>
            {tabsOpen ? (
              <div className="cmenu" role="menu" aria-label={`${name}'s tabs`}>
                {tabs.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className="mi"
                    role="menuitemradio"
                    aria-checked={t.id === tab}
                    disabled={!driving && t.id !== tab}
                    onClick={() => {
                      if (driving) onTab?.(t.id);
                      setTabsOpen(false);
                    }}
                  >
                    <span className="ell">{t.title || host(t.url)}</span>
                  </button>
                ))}
                {driving ? null : <p>Take over to switch tabs.</p>}
              </div>
            ) : null}
          </div>
        ) : (
          <div className="vtitle">{title}</div>
        )}
        {phone ? (
          size
        ) : (
          <button type="button" className="rb" onClick={closeScreen} aria-label="Close">
            <X className="i" />
          </button>
        )}
      </header>
      {driving && !pending ? address : null}
      {children}
      <footer className="vfoot">
        <p className="live-line" role="status">
          {face}
          <span className={driving || need || view.error ? "" : "shimmer"}>
            {view.error ?? need ?? viewerLine(s, driving).replace(/…$/, "")}
          </span>
        </p>
        {driving ? (
          <>
            {keys.length ? (
              <div className="keys" role="toolbar" aria-label="Keys" onMouseDown={(event) => event.preventDefault()}>
                {keys.map(([label, press]) => (
                  <button key={label} type="button" onClick={press}>
                    {label}
                  </button>
                ))}
              </div>
            ) : null}
            <Buttons
              no={view.screen === "tab" ? "I'm stuck" : undefined}
              yes="Hand back"
              onNo={() => giveBack(false, view, "stuck")}
              onYes={() => giveBack(false, view)}
            />
          </>
        ) : (
          <div className="cbtns">
            <button type="button" className="cbtn" onClick={() => takeOver(s.bot.id, view.itemId, view.screen)}>
              Take over
            </button>
          </div>
        )}
      </footer>
    </div>
  );
}

function BrowserScreen(props: ScreenProps) {
  const { view, s, phone } = props;
  const { driving: holding, full } = useHolding(props);
  const [readyClaim, setReadyClaim] = useState<string>();
  const pending = holding && readyClaim !== view.control?.claimId;
  const driving = holding && !pending;
  const stageRef = useRef<HTMLDivElement>(null);
  const box = useBox(stageRef);
  const [zoom, setZoom] = useState<Zoom>(FIT);
  const keys = useRef<HTMLTextAreaElement>(null);
  const touching = useRef(phone);
  const hold = holding ? view.control : undefined;
  const stream = useBrowserStream(s.bot.id, view.itemId, 1440, true, hold, view.openedAt, setReadyClaim, (open) => {
    if (!touching.current) return;
    if (open) keys.current?.focus({ preventScroll: true });
    else keys.current?.blur();
  });
  const kept = useRef(stream.frame);
  if (stream.frame || stream.tabClosed) kept.current = stream.frame;
  const frame = kept.current;
  const page: Size = { width: frame?.width ?? 0, height: frame?.height ?? 0 };
  const fit = fitSize(page, box);

  const { shownZoom, zoomed, toggle, pointerEvents } = useViewerZoom({
    stageRef,
    page,
    box,
    zoom,
    setZoom,
    full,
    driving,
    phone,
    gestureKey: stream.frame?.viewId,
    spot: stream.focus,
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
      const clamp = (d: number) => Math.max(-3000, Math.min(3000, Math.round(d)));
      stream.input({ type: "scroll", ...p, deltaX: clamp(dx), deltaY: clamp(dy) });
    },
  });

  const tab = stream.tabs.find((t) => t.id === frame?.targetId);
  const url = tab?.url ?? frame?.url ?? "";
  return (
    <Shell
      {...props}
      pending={pending && !stream.tabClosed}
      ratio={page.height ? page.width / page.height : undefined}
      sub={host(url) || "Chrome on the Mac mini"}
      tabs={stream.tabs}
      tab={frame?.targetId}
      onTab={(targetId) => stream.input({ type: "tab", targetId })}
      zoomed={zoomed}
      onZoom={toggle}
      address={
        stream.tabClosed ? null : (
          <form
            className="vaddr"
            onSubmit={(event) => {
              event.preventDefault();
              const field = event.currentTarget.elements.namedItem("address") as HTMLInputElement;
              if (!field.value.trim()) return;
              stream.input({ type: "goto", url: addressOf(field.value) });
              field.blur();
            }}
          >
            <button type="button" aria-label="Go back a page" onClick={() => stream.input({ type: "back" })}>
              <ArrowLeft className="i s" />
            </button>
            <input
              key={url}
              name="address"
              aria-label="Address"
              defaultValue={url === "about:blank" ? "" : url}
              placeholder="Search or type an address"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="go"
              onFocus={(event) => event.currentTarget.select()}
            />
          </form>
        )
      }
      keys={
        stream.tabClosed
          ? []
          : [
              ["Esc", () => stream.input({ type: "key", key: "Escape" })],
              ["Tab", () => stream.input({ type: "key", key: "Tab" })],
              ["Enter", () => stream.input({ type: "key", key: "Enter" })],
            ]
      }
    >
      <div
        className="vstage"
        ref={(el) => {
          stageRef.current = el;
          stream.ref.current = el;
        }}
        {...pointerEvents}
      >
        {frame && fit.width ? (
          <div
            className={`vpage${shownZoom.scale > 1 ? " zoomed" : ""}${stream.frame ? "" : " off"}`}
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
              src={`data:image/jpeg;base64,${frame.data}`}
              alt={`${botName(s.bot)}'s browser: ${frame.title || frame.url}`}
              draggable={false}
            />
          </div>
        ) : null}
        {stream.frame || stream.dialog ? null : (
          <p className="vwait">
            {stream.tabClosed ? null : <i />}
            {stream.message}
          </p>
        )}
        {stream.dialog && full ? (
          <DialogCard key={stream.dialog.id} dialog={stream.dialog} driving={holding} input={stream.input} />
        ) : null}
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
      </div>
    </Shell>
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
      className="acard vdialog"
      aria-label={choices.title}
      onPointerDown={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      onSubmit={(event) => {
        event.preventDefault();
        answer(true);
      }}
    >
      <p className="ct">{choices.title}</p>
      {dialog.message ? <p className="cd">{dialog.message}</p> : null}
      {dialog.kind === "prompt" ? (
        <div className="cfield">
          <input
            className="in"
            aria-label="Your answer"
            value={text}
            disabled={!driving}
            onChange={(event) => setText(event.target.value)}
          />
        </div>
      ) : null}
      {driving ? (
        <Buttons no={choices.dismiss} yes={choices.accept} onNo={() => answer(false)} onYes={() => answer(true)} />
      ) : (
        <p className="cwho">Take over to answer it.</p>
      )}
    </form>
  );
}

function DesktopScreen(props: ScreenProps) {
  const { driving, full } = useHolding(props);
  const rfb = useRef<RFB | null>(null);
  const keys = useRef<HTMLTextAreaElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const box = useBox(stageRef);
  const [page, setPage] = useState<Size>({ width: 0, height: 0 });
  const [zoom, setZoom] = useState<Zoom>(FIT);
  const { shownZoom, zoomed, toggle, pointerEvents } = useViewerZoom({
    stageRef,
    page,
    box,
    zoom,
    setZoom,
    full,
    driving,
    phone: props.phone,
  });

  return (
    <Shell
      {...props}
      sub="The Mac mini's desktop"
      zoomed={zoomed}
      onZoom={toggle}
      keys={[
        ["Type", () => keys.current?.focus()],
        ["Esc", () => rfb.current?.sendKey(ESCAPE, "Escape")],
        ["Tab", () => rfb.current?.sendKey(TAB, "Tab")],
        ["Enter", () => rfb.current?.sendKey(RETURN, "Enter")],
        [
          "Paste",
          async () => {
            const text = await navigator.clipboard.readText().catch(() => "");
            if (text) rfb.current?.clipboardPasteFrom(text);
          },
        ],
      ]}
    >
      <div className="vstage" {...pointerEvents}>
        <MacScreen control={driving && full} handle={rfb} viewport={stageRef} onSize={setPage} zoom={shownZoom} />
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
            if (e.key === "Backspace") rfb.current?.sendKey(BACKSPACE, "Backspace");
            if (e.key === "Enter") {
              e.preventDefault();
              rfb.current?.sendKey(RETURN, "Enter");
            }
          }}
        />
      </div>
    </Shell>
  );
}
