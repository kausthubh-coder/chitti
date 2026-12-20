import { avatarFace } from "@chitti/core/avatar.logic";
import { botName, previewLine } from "@chitti/core/bots.logic";
import type { useOrderedBots } from "../../lib/bots";
import { navigate } from "../../lib/router";
import { Avatar } from "../../ui/Avatar";

type OrderedBot = ReturnType<typeof useOrderedBots>[number];

export function RosterPins({ pins, current, size }: { pins: OrderedBot[]; current: string | null; size: number }) {
  if (!pins.length) return null;
  return (
    <div className="pins">
      {pins.map((b) => (
        <button
          key={b.id}
          type="button"
          className="pin"
          aria-current={current === b.id ? "true" : "false"}
          aria-label={`${botName(b.state.bot)}${b.status === "need" ? ", needs you" : ""}`}
          onClick={() => navigate({ name: "bot", botId: b.id })}
        >
          <Avatar bot={b.state.bot} face={avatarFace(b.state, b)} size={size} />
          <span>{botName(b.state.bot)}</span>
        </button>
      ))}
    </div>
  );
}

export function Preview({ b }: { b: OrderedBot }) {
  const { lead, text } = previewLine(b.status, b.line);
  return (
    <span className={`ln${lead ? " need" : ""}`}>
      {lead ? <b>{lead}</b> : null}
      {lead ? " · " : null}
      {text}
    </span>
  );
}
