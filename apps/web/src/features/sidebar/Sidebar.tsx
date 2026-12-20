import { avatarFace } from "@chitti/core/avatar.logic";
import { botName } from "@chitti/core/bots.logic";
import { timeLabel } from "@chitti/core/chat.logic";
import { todayOf, waitingLine } from "@chitti/core/today.logic";
import { Pin, Plus, Search, Settings, Star, Sun } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { useOrderedBots } from "../../lib/bots";
import { navigate, type Route } from "../../lib/router";
import { useChitti, useNow } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { Bubble } from "../../ui/bubbles";
import { Logo } from "../../ui/Logo";
import { PAGES } from "../pages";
import { saveSidebar, useSidebarPreferences } from "./preferences";
import { arrangeSidebar, botKey, movePin } from "./preferences.logic";
import { YouMenu } from "./YouMenu";
import "./sidebar.css";

export function Sidebar({
  route,
  user,
  onSearch,
  onNewBot,
}: {
  route: Route;
  user: string;
  onSearch: () => void;
  onNewBot: () => void;
}) {
  const { state } = useChitti();
  const ordered = useOrderedBots(state);
  const prefs = useSidebarPreferences();
  const [showHidden, setShowHidden] = useState(false);
  const { bots, hiddenCount } = arrangeSidebar(ordered, prefs, showHidden);
  const [dragged, setDragged] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const canMove = (id: string) => {
    const from = bots.find((v) => v.id === dragged);
    const to = bots.find((v) => v.id === id);
    return from && to && from !== to && to.status === from.status && prefs.pins.includes(botKey(to.state.bot));
  };
  const waiting = todayOf(state).count;
  const now = useNow();
  const [menu, setMenu] = useState(false);
  const foot = useRef<HTMLDivElement>(null);

  function moveFocus(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing) return;
    if (event.altKey) {
      const by = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
      const origin = bots[index];
      if (!origin || !by || !prefs.pins.includes(botKey(origin.state.bot))) return;
      event.preventDefault();
      saveSidebar((latest) => movePin(latest, origin, bots[index + by]));
      const row = event.currentTarget;
      requestAnimationFrame(() => row.scrollIntoView({ block: "nearest" }));
      return;
    }
    let next: number;
    if (event.key === "ArrowUp") next = index - 1;
    else if (event.key === "ArrowDown") next = index + 1;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = bots.length - 1;
    else return;
    event.preventDefault();
    const bot = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>("button.bot")[next];
    bot?.focus();
    bot?.scrollIntoView({ block: "nearest" });
  }

  useEffect(() => {
    if (!menu) return;
    const close = (e: PointerEvent) => {
      if (
        !foot.current?.parentElement?.querySelector(".youmenu")?.contains(e.target as Node) &&
        !foot.current?.contains(e.target as Node)
      )
        setMenu(false);
    };
    addEventListener("pointerdown", close);
    return () => removeEventListener("pointerdown", close);
  }, [menu]);

  return (
    <aside className="side" aria-label="Bots">
      <div className="stop">
        <Logo />
        <Bubble type="button" className="search" onClick={onSearch}>
          <Search className="i s" />
          Search<span className="kbd">Ctrl K</span>
        </Bubble>
        <Bubble type="button" className="fab" onClick={onNewBot} aria-label="New bot" title="New bot">
          <Plus className="i" />
        </Bubble>
      </div>
      <nav className="bots">
        <button
          type="button"
          className="todayrow"
          aria-current={route.name === "today" ? "true" : "false"}
          onClick={() => navigate({ name: "today" })}
        >
          <span className="sun">
            <Sun className="i" />
          </span>
          <span className="grow">
            <b>Today</b>
            <span>{waitingLine(waiting)}</span>
          </span>
          {waiting ? <span className="count">{waiting}</span> : null}
        </button>
        <span className="todaysep" />
        {bots.map((b, index) => (
          <button
            key={b.id}
            draggable={prefs.pins.includes(botKey(b.state.bot))}
            data-dragging={dragged === b.id || undefined}
            data-over={over === b.id || undefined}
            onDragStart={(event) => {
              if (!prefs.pins.includes(botKey(b.state.bot))) {
                event.preventDefault();
                return;
              }
              event.dataTransfer.setData("application/x-chitti-pin", b.id);
              event.dataTransfer.effectAllowed = "move";
              setDragged(b.id);
            }}
            onDragOver={(event) => {
              if (!canMove(b.id)) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
              setOver(b.id);
            }}
            onDrop={(event) => {
              if (!canMove(b.id)) return;
              event.preventDefault();
              const source = bots.find((v) => v.id === dragged);
              if (source) saveSidebar((latest) => movePin(latest, source, b));
              setDragged(null);
              setOver(null);
            }}
            onDragEnd={() => {
              setDragged(null);
              setOver(null);
            }}
            type="button"
            className="bot"
            aria-current={route.name === "bot" && route.botId === b.id ? "true" : "false"}
            onKeyDown={(event) => moveFocus(event, index)}
            onClick={() => navigate({ name: "bot", botId: b.id })}
          >
            <Avatar bot={b.state.bot} face={avatarFace(b.state, b)} />
            <span className="nm">
              <b>{botName(b.state.bot)}</b>
              {b.state.bot.primary ? <Star className="i s sidepin" aria-label="Primary bot" /> : null}
              {prefs.pins.includes(botKey(b.state.bot)) ? <Pin className="i s sidepin" aria-label="Pinned" /> : null}
              {b.status === "done" || !b.state.works?.[0]?.label ? null : (
                <span className="chip">{b.state.works[0].label}</span>
              )}
            </span>
            <span className={`tm${b.status === "need" ? " need" : ""}`}>
              {b.status === "work" ? "now" : timeLabel(b.statusAt, now)}
            </span>
            <span className="ln">{b.line}</span>
          </button>
        ))}
        {hiddenCount > 0 ? (
          <button
            type="button"
            className="btn ghost hidden-bots"
            aria-expanded={showHidden}
            onClick={() => setShowHidden((v) => !v)}
          >
            {showHidden ? "Hide quiet bots" : `Show hidden bots (${hiddenCount})`}
          </button>
        ) : null}
        {ordered.length === 0 ? (
          <button type="button" className="empty-bots" onClick={onNewBot}>
            <b>No bots yet</b>
            <span>Make your first one: it gets its own chat, folder and memory.</span>
          </button>
        ) : null}
      </nav>
      <div className="foot" ref={foot}>
        <button type="button" className="you" onClick={() => setMenu((m) => !m)} aria-label="You" aria-expanded={menu}>
          <span className="face">K</span>
          <span className="who">
            <b>Kausthubh</b>
            <span>{user === "local" ? "on this Mac" : user}</span>
          </span>
        </button>
        <button
          type="button"
          className="navi"
          aria-current={route.name === "settings" || PAGES.some((p) => p.name === route.name) ? "page" : undefined}
          aria-label="Settings"
          title="Settings"
          onClick={() => navigate({ name: "settings" })}
        >
          <Settings className="i" />
        </button>
      </div>
      {menu ? <YouMenu onClose={() => setMenu(false)} /> : null}
    </aside>
  );
}
