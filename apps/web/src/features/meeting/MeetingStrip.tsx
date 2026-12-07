import { botName } from "@chitti/core/bots.logic";
import type { BotState } from "@chitti/core/protocol";
import { Video } from "lucide-react";
import { client, useNow } from "../../lib/store";
import { Film } from "../../ui/bubbles";
import "./meeting.css";

const minutes = (ms: number) => {
  const m = Math.max(0, Math.floor(ms / 60_000));
  return m < 1 ? "just now" : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};

export function MeetingStrip({ s }: { s: BotState }) {
  const now = useNow(15_000);
  const meeting = s.meeting;
  if (!meeting) return null;
  const name = botName(s.bot);
  const live = meeting.status === "live";
  return (
    <section className={`meetstrip bot-${s.bot.color}`} aria-label={`${name} in Google Meet`}>
      <span className="mtile" aria-hidden="true">
        <Video className="i s" />
      </span>
      <span className="grow">
        <b>{live ? "Taking notes in Google Meet" : "Asking to join Google Meet"}</b>
        <span role="status">
          {live ? (
            <>
              <i className="rec" aria-hidden="true" />
              Captions on · {minutes(now - meeting.at)}
            </>
          ) : (
            "Waiting for the host to let it in"
          )}
        </span>
      </span>
      <button
        type="button"
        className="ctl end"
        onClick={() => client.send({ type: "turn.stop", botId: s.bot.id })}
        aria-label={live ? `${name}: leave the meeting` : `${name}: stop joining`}
      >
        <Film tone="decline" />
        {live ? "Leave" : "Cancel"}
      </button>
    </section>
  );
}
