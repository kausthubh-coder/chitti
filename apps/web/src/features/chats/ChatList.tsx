import { askTitle } from "@chitti/core/ask.logic";
import { avatarFace } from "@chitti/core/avatar.logic";
import { botName, chatList, isPinned, rowWords } from "@chitti/core/bots.logic";
import { isUnread, timeLabel } from "@chitti/core/chat.logic";
import { withoutHidden } from "@chitti/core/hidden.logic";
import { chatStep, nextChat } from "@chitti/core/shortcuts.logic";
import type { BotRow } from "@chitti/core/state.logic";
import { Pin, Plus, Search, Settings, SquarePen, X } from "lucide-react";
import {
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { useOrderedBots } from "../../lib/bots";
import { holdsText, onMac, somethingOnTop } from "../../lib/keys";
import { revealMessage } from "../../lib/reveal";
import { navigate, type Route } from "../../lib/router";
import { useChitti, useNow } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { Offline } from "../../ui/Offline";
import { NeedsYouRow } from "../pages/NeedsYou";
import { type MenuAt, RowMenu, rowActions } from "./RowMenu";
import { SearchResults } from "./SearchResults";
import { Spot } from "./Spot";
import { SwipeRow } from "./SwipeRow";
import { setHidden, setSkipped, useHidden, useSkipped } from "./saved";
import { type Order, useSettledOrder } from "./useSettledOrder";
import "./chats.css";

const LONG_PRESS_MS = 420;
const DRIFT_PX = 8;

function useRowGestures(openMenu: (at: MenuAt) => void) {
  const press = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null);
  const held = useRef(false);
  const cancel = () => {
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
  };
  return (botId: string) => ({
    onContextMenu: (event: MouseEvent<HTMLButtonElement>) => {
      event.preventDefault();
      cancel();
      const from = event.currentTarget;
      const box = from.getBoundingClientRect();
      const byKey = event.clientX === 0 && event.clientY === 0;
      openMenu({
        botId,
        from,
        x: byKey ? box.left + 24 : event.clientX,
        y: byKey ? box.bottom - 8 : event.clientY,
      });
    },
    onPointerDown: (event: PointerEvent<HTMLButtonElement>) => {
      held.current = false;
      if (event.pointerType === "mouse") return;
      const { currentTarget: from, clientX: x, clientY: y } = event;
      const timer = setTimeout(() => {
        held.current = true;
        press.current = null;
        navigator.vibrate?.(8);
        openMenu({ botId, from, x, y });
      }, LONG_PRESS_MS);
      press.current = { timer, x, y };
    },
    onPointerMove: (event: PointerEvent<HTMLButtonElement>) => {
      const start = press.current;
      if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > DRIFT_PX) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onClick: () => {
      if (held.current) held.current = false;
      else navigate({ name: "bot", botId });
    },
  });
}

function moveFocus(event: KeyboardEvent<HTMLElement>) {
  const rows = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("[data-chat]")];
  const index = rows.indexOf(event.target as HTMLButtonElement);
  if (index < 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  const inPins = rows[index]!.classList.contains("pin");
  const next =
    event.key === "ArrowUp" || (inPins && event.key === "ArrowLeft")
      ? index - 1
      : event.key === "ArrowDown" || (inPins && event.key === "ArrowRight")
        ? index + 1
        : event.key === "Home"
          ? 0
          : event.key === "End"
            ? rows.length - 1
            : null;
  if (next === null) return;
  event.preventDefault();
  rows[next]?.focus();
  rows[next]?.scrollIntoView({ block: "nearest" });
}

const PEEK_SPEAKS_MS = 5000;
const UNDO_MS = 5000;

function Peek({ row, away, onTop }: { row: BotRow | undefined; away: boolean; onTop: () => void }) {
  const [says, setSays] = useState<string | null>(null);
  const card = row?.card;
  const id = away ? card?.id : undefined;
  useEffect(() => {
    if (!id) return;
    setSays(id);
    const timer = setTimeout(() => setSays(null), PEEK_SPEAKS_MS);
    return () => clearTimeout(timer);
  }, [id]);
  if (!row || !card) return null;
  const asked = askTitle(card.card);
  return (
    <button
      type="button"
      className="peek"
      data-on={away || undefined}
      tabIndex={away ? 0 : -1}
      aria-hidden={!away}
      aria-label={`${botName(row.state.bot)} is waiting: ${asked}. Go to the top`}
      onClick={onTop}
    >
      <span className="peeksay ell" data-on={(away && says === id) || undefined}>
        {asked}
      </span>
      <Avatar bot={row.state.bot} face={away ? "need" : "resting"} size={40} />
    </button>
  );
}

export function ChatList({ route, phone, onNewBot }: { route: Route; phone: boolean; onNewBot: () => void }) {
  const { state, hasState } = useChitti();
  const bots = useOrderedBots(state);
  const hidden = useHidden();
  const skipped = useSkipped();
  const now = useNow();
  const scroll = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const [showHidden, setShowHidden] = useState(false);
  const [query, setQuery] = useState("");
  const [finding, setFinding] = useState(false);
  const [scope, setScope] = useState<string | null>(null);
  const [menu, setMenu] = useState<MenuAt | null>(null);
  const [undo, setUndo] = useState<BotRow | null>(null);
  const gestures = useRowGestures(setMenu);
  const current = route.name === "bot" ? route.botId : null;
  const byId = new Map(bots.map((b) => [b.id, b]));

  const searching = finding || query.trim().length > 0;
  const plan = chatList(bots, { skipped, open: phone ? null : current });
  const quiet = withoutHidden(plan.rest, hidden);
  const wanted: Order = {
    spot: plan.spot?.card ? { id: plan.spot.id, card: plan.spot.card } : null,
    pins: plan.pins.map((b) => b.id),
    rest: (showHidden ? plan.rest : quiet.shown).map((b) => b.id),
  };
  const { shown, scrolled, moveNow } = useSettledOrder(wanted, scroll, !searching);
  const live = (ids: readonly string[]) => ids.flatMap((id) => byId.get(id) ?? []);
  const spot = shown.spot && byId.get(shown.spot.id);
  const pins = live(shown.pins);
  const rows = live(shown.rest);

  const find = useCallback(() => {
    if (!phone) flushSync(() => setFinding(true));
    search.current?.focus();
    search.current?.select();
  }, [phone]);
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "k") return;
      event.preventDefault();
      if (!phone) return find();
      navigate({ name: "home" });
      requestAnimationFrame(find);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [phone, find]);

  const step = useRef((_by: 1 | -1) => {});
  step.current = (by) => {
    const { spot, pins, rest } = chatList(bots, { skipped });
    const all = [...(spot ? [spot] : []), ...pins, ...(showHidden ? rest : withoutHidden(rest, hidden).shown)];
    const botId = nextChat(
      all.map(({ id }) => id),
      current,
      by,
    );
    if (botId) navigate({ name: "bot", botId });
  };
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      const by = chatStep(event);
      if (!by || event.defaultPrevented || holdsText(event.target) || somethingOnTop()) return;
      event.preventDefault();
      step.current(by);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  const openCard = current ? byId.get(current)?.card?.id : undefined;
  useEffect(() => {
    if (openCard && skipped.includes(openCard)) setSkipped(openCard, false);
  }, [openCard, skipped]);
  useEffect(() => {
    if (!undo) return;
    const timer = setTimeout(() => setUndo(null), UNDO_MS);
    return () => clearTimeout(timer);
  }, [undo]);

  const openAsk = (id: string, cardId: string) => {
    navigate({ name: "bot", botId: id });
    revealMessage(id, cardId);
  };
  const actionsFor = (b: BotRow) =>
    rowActions(b, hidden, (row, hid) => {
      moveNow();
      setUndo(hid ? row : null);
    });
  const chatProps = (b: BotRow) => ({
    type: "button" as const,
    "data-chat": b.id,
    "data-state": b.status,
    "aria-current": current === b.id ? ("true" as const) : undefined,
    ...gestures(b.id),
  });
  const faceOf = (b: BotRow) => avatarFace(b.state, b, isUnread(b.state));
  const dot = (b: BotRow) => (isUnread(b.state) ? <i className="unread" /> : null);
  const words = (b: BotRow) => (
    <span className="sr">
      {rowWords(b, faceOf(b) === "error", isUnread(b.state), isPinned(b.state.bot))
        .map((word) => `, ${word}`)
        .join("")}
    </span>
  );
  const clear = () => {
    setQuery("");
    setScope(null);
    setFinding(false);
    search.current?.blur();
  };
  const close = () => {
    flushSync(clear);
    opener.current?.focus();
  };
  const scoped = scope ? byId.get(scope) : undefined;
  const menuRow = menu ? byId.get(menu.botId) : undefined;
  const settings = (
    <button
      type="button"
      className={phone ? "tap" : "setrow"}
      aria-label="Settings"
      title={phone ? "Settings" : undefined}
      aria-current={current || route.name === "home" || route.name === "needs" ? undefined : "page"}
      onClick={() => navigate({ name: "settings" })}
    >
      <Settings className="i" />
      {phone ? null : "Settings"}
    </button>
  );
  const bar = (
    <>
      {phone || searching ? (
        <search className="searchfield">
          <Search className="i s" aria-hidden />
          {scoped ? (
            <button
              type="button"
              className="inchat"
              aria-label={`Search all chats, not only ${botName(scoped.state.bot)}`}
              onClick={() => setScope(null)}
            >
              <Avatar bot={scoped.state.bot} face="resting" size={24} />
              <span className="ell">{botName(scoped.state.bot)}</span>
            </button>
          ) : null}
          <input
            ref={search}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onFocus={() => setFinding(true)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              const results = event.currentTarget.closest(".chats")?.querySelectorAll<HTMLButtonElement>(".hit");
              if (event.key === "Escape") close();
              else if (event.key === "Backspace" && !query && scope) setScope(null);
              else if (event.key === "Enter" && query.trim()) results?.[0]?.click();
              else if (event.key === "ArrowDown") results?.[0]?.focus();
              else return;
              event.preventDefault();
            }}
            type="text"
            enterKeyHint="search"
            placeholder={scoped ? "" : "Search"}
            aria-label="Search bots and messages"
            autoComplete="off"
          />
        </search>
      ) : (
        <button
          ref={opener}
          type="button"
          className="tap"
          aria-label="Search chats"
          title={`Search (${onMac ? "⌘" : "Ctrl"} K)`}
          onClick={find}
        >
          <Search className="i" />
        </button>
      )}
      {searching ? (
        <button type="button" className="tap" aria-label="Close search" onClick={close}>
          <X className="i" />
        </button>
      ) : (
        <button type="button" className="tap" aria-label="New bot" title="New bot" onClick={onNewBot}>
          {phone ? <SquarePen className="i" /> : <Plus className="i" />}
        </button>
      )}
    </>
  );
  return (
    <aside className={phone ? "pscreen chats" : "side chats"} aria-label="Chats">
      {phone ? <div className="sbar-space" /> : null}
      <Offline />
      <header className="listhead">
        <h1 className={phone ? "large" : "sr"}>Chats</h1>
        {searching ? null : (
          <Peek
            row={plan.spot ?? undefined}
            away={scrolled && plan.spot !== null}
            onTop={() => scroll.current?.scrollTo({ top: 0, behavior: "smooth" })}
          />
        )}
        {phone ? null : bar}
      </header>
      {searching ? (
        <div className="scroll">
          <SearchResults
            query={query}
            scope={scope}
            bots={bots}
            onQuery={setQuery}
            onScope={(id) => {
              setScope(id);
              search.current?.focus();
            }}
            onDone={clear}
          />
        </div>
      ) : (
        <div className="scroll" ref={scroll} data-scrolled={scrolled || undefined}>
          <nav aria-label="Chats" onKeyDown={moveFocus}>
            <NeedsYouRow current={route.name === "needs"} />
            <div aria-live="polite">
              {shown.spot && spot ? (
                <div data-row={spot.id} data-kind="spot" className="spotwrap" key={shown.spot.card.id}>
                  <Spot
                    row={spot}
                    card={shown.spot.card}
                    size={phone ? 76 : 64}
                    now={now}
                    onOpen={() => shown.spot && openAsk(spot.id, shown.spot.card.id)}
                    onSkip={() => {
                      moveNow();
                      if (shown.spot) setSkipped(shown.spot.card.id, true);
                    }}
                    onAnswer={moveNow}
                  />
                </div>
              ) : null}
            </div>
            {pins.length ? (
              <div className="pins" data-count={pins.length}>
                {pins.map((b) => (
                  <div key={b.id} data-row={b.id} data-kind="pin" className="pinwrap">
                    <button className="pin" {...chatProps(b)}>
                      {b.card ? <span className="says ell">{askTitle(b.card.card)}</span> : null}
                      <Avatar bot={b.state.bot} face={faceOf(b)} size={phone ? 84 : 56} />
                      <span className="pinname">
                        {dot(b)}
                        <span className="ell">{botName(b.state.bot)}</span>
                        {words(b)}
                      </span>
                      {phone ? <span className="pinline ell">{b.status === "work" ? b.line : ""}</span> : null}
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
            {rows.map((b) => (
              <SwipeRow key={b.id} data-row={b.id} data-kind="row" {...actionsFor(b)}>
                <button className="bot" {...chatProps(b)} data-failed={faceOf(b) === "error" || undefined}>
                  {phone ? <span className="gutter">{dot(b)}</span> : null}
                  <Avatar bot={b.state.bot} face={faceOf(b)} size={phone ? 52 : 40} />
                  <span className="lines">
                    <span className="nm">
                      <b className="ell">{botName(b.state.bot)}</b>
                      {phone ? null : dot(b)}
                      {isPinned(b.state.bot) ? <Pin className="pinned" aria-hidden /> : null}
                      {words(b)}
                      <time>{timeLabel(b.statusAt, now)}</time>
                    </span>
                    <span className="ln">{b.line}</span>
                  </span>
                </button>
              </SwipeRow>
            ))}
            {quiet.hiddenCount > 0 ? (
              <button
                type="button"
                className="hidden-bots"
                aria-expanded={showHidden}
                onClick={() => {
                  moveNow();
                  setShowHidden((all) => !all);
                }}
              >
                {showHidden ? "Show fewer" : `${quiet.hiddenCount} hidden`}
              </button>
            ) : null}
            {hasState && bots.length === 0 ? (
              <button type="button" className="empty-bots" onClick={onNewBot}>
                <b>No bots yet</b>
                <span>Make your first one: it gets its own chat, folder and memory.</span>
              </button>
            ) : null}
          </nav>
        </div>
      )}
      {undo ? (
        <div className="toast" role="status">
          <span className="ell">{botName(undo.state.bot)} is hidden until it needs you</span>
          <button
            type="button"
            onClick={() => {
              moveNow();
              setHidden(undo.state.bot, false);
              setUndo(null);
            }}
          >
            Undo
          </button>
        </div>
      ) : null}
      {phone ? (
        <div className="listbar">
          {searching ? null : settings}
          {bar}
        </div>
      ) : (
        settings
      )}
      {menu && menuRow ? (
        <RowMenu row={menuRow} at={menu} actions={actionsFor(menuRow)} onClose={() => setMenu(null)} />
      ) : null}
    </aside>
  );
}
