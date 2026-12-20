import { avatarFace } from "@chitti/core/avatar.logic";
import { botName } from "@chitti/core/bots.logic";
import { timeLabel } from "@chitti/core/chat.logic";
import { Plus } from "lucide-react";
import { useOrderedBots } from "../../lib/bots";
import { navigate } from "../../lib/router";
import { useChitti, useNow } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { Bubble } from "../../ui/bubbles";
import { Logo } from "../../ui/Logo";

export function PhoneHome({ onNewBot }: { onNewBot: () => void }) {
  const { state } = useChitti();
  const bots = useOrderedBots(state);
  const now = useNow();
  return (
    <div className="pscreen tabbed">
      <div className="sbar-space" />
      <div className="ptop">
        <Logo />
        <h2>Chitti</h2>
        <span className="grow" />
        <Bubble type="button" className="fab" onClick={onNewBot} aria-label="New bot">
          <Plus className="i" />
        </Bubble>
      </div>
      <div className="scroll">
        {bots.map((b) => (
          <button key={b.id} type="button" className="bot" onClick={() => navigate({ name: "bot", botId: b.id })}>
            <Avatar bot={b.state.bot} face={avatarFace(b.state, b)} size={52} />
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
