import { avatarFace } from "@chitti/core/avatar.logic";
import { botName, roster } from "@chitti/core/bots.logic";
import { timeLabel } from "@chitti/core/chat.logic";
import { Plus, Star } from "lucide-react";
import { useOrderedBots } from "../../lib/bots";
import { navigate } from "../../lib/router";
import { useChitti, useNow } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { Bubble } from "../../ui/bubbles";
import { Logo } from "../../ui/Logo";
import { Preview, RosterPins } from "../sidebar/Roster";

export function PhoneHome({ onNewBot }: { onNewBot: () => void }) {
  const { state } = useChitti();
  const { pins, rest } = roster(useOrderedBots(state));
  const now = useNow();
  const empty = !pins.length && !rest.length;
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
        <RosterPins pins={pins} current={null} size={72} />
        {rest.map((b) => (
          <button key={b.id} type="button" className="bot" onClick={() => navigate({ name: "bot", botId: b.id })}>
            <Avatar bot={b.state.bot} face={avatarFace(b.state, b)} size={52} />
            <span className="nm">
              <b>{botName(b.state.bot)}</b>
              {b.state.bot.primary ? <Star className="i s sidepin" aria-label="Primary bot" /> : null}
              {b.state.bot.task ? <span className="chip">{b.state.bot.task}</span> : null}
            </span>
            <span className={`tm${b.status === "need" ? " need" : ""}`}>
              {b.status === "work" ? "now" : timeLabel(b.statusAt, now)}
            </span>
            <Preview b={b} />
          </button>
        ))}
        {empty ? (
          <button type="button" className="empty-bots" onClick={onNewBot}>
            <b>No bots yet</b>
            <span>Make your first one: it gets its own chat, folder and memory.</span>
          </button>
        ) : null}
      </div>
    </div>
  );
}
