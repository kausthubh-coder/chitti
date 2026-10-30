import { botName } from "@chitti/core/bots.logic";
import { timeLabel } from "@chitti/core/chat.logic";
import { Plus, Search, Settings } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useOrderedBots } from "../../lib/bots";
import { navigate, type Route } from "../../lib/router";
import { useChitti, useNow } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { useLiquid } from "../../ui/Glass";
import { Logo } from "../../ui/Logo";
import { PAGES } from "../pages";
import { YouMenu } from "./YouMenu";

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
  const rim = useLiquid(false);
  const { state } = useChitti();
  const bots = useOrderedBots(state);
  const now = useNow();
  const [menu, setMenu] = useState(false);
  const foot = useRef<HTMLDivElement>(null);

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
        <button type="button" className="search" onClick={onSearch}>
          <Search className="i s" />
          Search<span className="kbd">Ctrl K</span>
        </button>
        <button type="button" className="fab" ref={rim} onClick={onNewBot} aria-label="New bot" title="New bot">
          <Plus className="i" />
        </button>
      </div>
      <nav className="bots">
        {bots.map((b) => (
          <button
            key={b.id}
            type="button"
            className="bot"
            aria-current={route.name === "bot" && route.botId === b.id ? "true" : "false"}
            onClick={() => navigate({ name: "bot", botId: b.id })}
          >
            <Avatar bot={b.state.bot} status={b.status} />
            <span className="nm">
              <b>{botName(b.state.bot)}</b>
            </span>
            <span className={`tm${b.status === "need" ? " need" : ""}`}>
              {b.status === "work" ? "now" : timeLabel(b.statusAt, now)}
            </span>
            <span className="ln">{b.line}</span>
          </button>
        ))}
        {bots.length === 0 ? (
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
