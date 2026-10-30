import { botName } from "@chitti/core/bots.logic";
import { timeLabel } from "@chitti/core/chat.logic";
import { Plus, Search, Settings } from "lucide-react";
import { useOrderedBots } from "../../lib/bots";
import { navigate } from "../../lib/router";
import { useChitti, useNow } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { useLiquid } from "../../ui/Glass";
import { Logo } from "../../ui/Logo";

export function PhoneHome({ onSearch, onNewBot }: { onSearch: () => void; onNewBot: () => void }) {
  const rim = useLiquid(false);
  const { state } = useChitti();
  const bots = useOrderedBots(state);
  const now = useNow();
  return (
    <div className="pscreen">
      <div className="sbar-space" />
      <div className="ptop">
        <Logo />
        <h2>Chitti</h2>
        <span className="grow" />
        <button
          type="button"
          className="fab"
          ref={rim}
          onClick={() => navigate({ name: "settings" })}
          aria-label="Settings"
        >
          <Settings className="i" />
        </button>
        <button type="button" className="fab" ref={rim} onClick={onSearch} aria-label="Search">
          <Search className="i" />
        </button>
        <button type="button" className="fab" ref={rim} onClick={onNewBot} aria-label="New bot">
          <Plus className="i" />
        </button>
      </div>
      <div className="scroll">
        {bots.map((b) => (
          <button key={b.id} type="button" className="bot" onClick={() => navigate({ name: "bot", botId: b.id })}>
            <Avatar bot={b.state.bot} status={b.status} size={52} />
            <span className="nm">
              <b>{botName(b.state.bot)}</b>
              {b.state.bot.task ? <span className="chip">{b.state.bot.task}</span> : null}
            </span>
            <span className={`tm${b.status === "need" ? " need" : ""}`}>
              {b.status === "work" ? "now" : timeLabel(b.statusAt, now)}
            </span>
            <span className="ln">{b.line}</span>
          </button>
        ))}
        {!bots.length ? (
          <button type="button" className="empty-bots" onClick={onNewBot}>
            <b>No bots yet</b>
            <span>Make your first one: it gets its own chat, folder and memory.</span>
          </button>
        ) : null}
      </div>
    </div>
  );
}
