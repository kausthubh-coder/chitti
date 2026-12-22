import { avatarFace } from "@chitti/core/avatar.logic";
import { botName, chatList, chatSignal, SIGNAL_LABEL } from "@chitti/core/bots.logic";
import { openRequests, timeLabel } from "@chitti/core/chat.logic";
import { ChevronRight, Hand, Search, Settings, SquarePen, X } from "lucide-react";
import { type KeyboardEvent, type MouseEvent, type PointerEvent, type RefObject, useRef, useState } from "react";
import { useOrderedBots } from "../../lib/bots";
import { useUnreadChats } from "../../lib/read";
import { revealMessage } from "../../lib/reveal";
import { navigate, type Route } from "../../lib/router";
import { useChitti, useNow } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { Film } from "../../ui/bubbles";
import { LargePage } from "../../ui/LargePage";
import { Offline } from "../../ui/Offline";
import { useHidden } from "./hidden";
import { withoutHidden } from "./hidden.logic";
import { type MenuAt, RowMenu } from "./RowMenu";
import { SearchResults } from "./SearchResults";
import "./chats.css";

type ChatRow = ReturnType<typeof useOrderedBots>[number];

const LONG_PRESS_MS = 420;
const DRIFT_PX = 10;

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

function Signal({ row, unread }: { row: ChatRow; unread: boolean }) {
  const signal = chatSignal(row, unread);
  if (!signal) return null;
  return <i className={`signal ${signal}`} role="img" aria-label={SIGNAL_LABEL[signal]} />;
}

function NeedsYou() {
  return <Hand className="needs" role="img" aria-label="Needs you" />;
}

export function ChatList({
  route,
  phone,
  search,
  onNewBot,
  onDetails,
}: {
  route: Route;
  phone: boolean;
  search: RefObject<HTMLInputElement | null>;
  onNewBot: () => void;
  onDetails: (botId: string) => void;
}) {
  const { state } = useChitti();
  const ordered = useOrderedBots(state);
  const unread = useUnreadChats(ordered);
  const hidden = useHidden();
  const [showHidden, setShowHidden] = useState(false);
  const { pins, rest } = chatList(ordered);
  const quiet = withoutHidden(rest, hidden);
  const waiting = ordered.filter((b) => b.status === "need");
  const openFirstWaiting = () => {
    const first = waiting[0];
    if (!first) return;
    navigate({ name: "bot", botId: first.id });
    const request = openRequests(state.cards, first.id)[0];
    if (request) revealMessage(first.id, request.id);
  };
  const rows = showHidden ? rest : quiet.shown;
  const now = useNow();
  const [query, setQuery] = useState("");
  const [menu, setMenu] = useState<MenuAt | null>(null);
  const gestures = useRowGestures(setMenu);
  const current = route.name === "bot" ? route.botId : null;
  const searching = query.trim().length > 0;
  const menuRow = menu ? ordered.find((b) => b.id === menu.botId) : undefined;
  const chatProps = (b: ChatRow) => ({
    type: "button" as const,
    "data-chat": b.id,
    "aria-current": current === b.id ? ("true" as const) : undefined,
    ...gestures(b.id),
  });
  const clear = () => {
    setQuery("");
    search.current?.blur();
  };
  return (
    <aside className={phone ? "pscreen chats" : "side chats"} aria-label="Chats">
      {phone ? <div className="sbar-space" /> : null}
      <Offline />
      <LargePage title="Chats">
        {searching ? (
          <SearchResults query={query} bots={ordered} onDone={clear} />
        ) : (
          <nav aria-label="Chats" onKeyDown={moveFocus}>
            {waiting.length ? (
              <button type="button" className="waiting" onClick={openFirstWaiting}>
                <Hand className="needs" aria-hidden />
                <span className="grow">{waiting.length} waiting for you</span>
                <ChevronRight className="i s" aria-hidden />
              </button>
            ) : null}
            {pins.length ? (
              <div className="pins" data-count={pins.length}>
                {pins.map((b) => (
                  <button key={b.id} className="pin" {...chatProps(b)}>
                    <Avatar
                      bot={b.state.bot}
                      face={avatarFace(b.state, b, unread.has(b.id))}
                      size={phone ? 84 : 64}
                      dot={false}
                    />
                    <span className="pinname">
                      <Signal row={b} unread={unread.has(b.id)} />
                      <span className="ell">{botName(b.state.bot)}</span>
                      {b.status === "need" ? <NeedsYou /> : null}
                    </span>
                  </button>
                ))}
              </div>
            ) : null}
            {rows.map((b) => (
              <button key={b.id} className="bot" {...chatProps(b)}>
                <span className="gutter">
                  <Signal row={b} unread={unread.has(b.id)} />
                </span>
                <Avatar
                  bot={b.state.bot}
                  face={avatarFace(b.state, b, unread.has(b.id))}
                  size={phone ? 52 : 44}
                  dot={false}
                />
                <span className="lines">
                  <span className="nm">
                    <b className="ell">{botName(b.state.bot)}</b>
                    <time>{timeLabel(b.statusAt, now)}</time>
                  </span>
                  <span className="lnrow">
                    <span className="ln">{b.line}</span>
                    {b.status === "need" ? <NeedsYou /> : null}
                  </span>
                </span>
              </button>
            ))}
            {quiet.hiddenCount > 0 ? (
              <button
                type="button"
                className="hidden-bots"
                aria-expanded={showHidden}
                onClick={() => setShowHidden((shown) => !shown)}
              >
                {showHidden ? "Hide quiet bots" : `Show hidden bots (${quiet.hiddenCount})`}
              </button>
            ) : null}
            {ordered.length === 0 ? (
              <button type="button" className="empty-bots" onClick={onNewBot}>
                <b>No bots yet</b>
                <span>Make your first one: it gets its own chat, folder and memory.</span>
              </button>
            ) : null}
          </nav>
        )}
      </LargePage>
      <div className="listbar">
        <button
          type="button"
          className="tap"
          aria-label="Settings"
          title="Settings"
          aria-current={current || route.name === "home" ? undefined : "page"}
          onClick={() => navigate({ name: "settings" })}
        >
          <Settings className="i" />
        </button>
        <search className="searchfield">
          <Film tone="field" />
          <Search className="i s" aria-hidden />
          <input
            ref={search}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              const results = event.currentTarget.closest(".chats")?.querySelectorAll<HTMLButtonElement>(".hit");
              if (event.key === "Escape") clear();
              else if (event.key === "Enter") results?.[0]?.click();
              else if (event.key === "ArrowDown") results?.[0]?.focus();
              else return;
              event.preventDefault();
            }}
            type="text"
            enterKeyHint="search"
            placeholder="Search"
            aria-label="Search bots and messages"
            autoComplete="off"
          />
          {query ? (
            <button type="button" className="clear" aria-label="Clear search" onClick={clear}>
              <X className="i s" />
            </button>
          ) : null}
        </search>
        <button type="button" className="tap" aria-label="New bot" title="New bot" onClick={onNewBot}>
          <SquarePen className="i" />
        </button>
      </div>
      {menu && menuRow ? (
        <RowMenu
          s={menuRow.state}
          at={menu}
          working={menuRow.status === "work"}
          unread={unread.has(menuRow.id)}
          onDetails={() => onDetails(menuRow.id)}
          onClose={() => setMenu(null)}
        />
      ) : null}
    </aside>
  );
}
