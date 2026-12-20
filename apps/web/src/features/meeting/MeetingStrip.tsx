import { botName } from "@chitti/core/bots.logic";
import type { BotState } from "@chitti/core/protocol";
import { Check, Copy, Video } from "lucide-react";
import { useEffect, useState } from "react";
import { client, useChitti, useNow } from "../../lib/store";
import { Bubble, Film } from "../../ui/bubbles";
import { liveMeetingCode } from "./meeting.logic";
import "./meeting.css";

const minutes = (ms: number) => {
  const m = Math.max(0, Math.floor(ms / 60_000));
  return m < 1 ? "just now" : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};

function CopyMeetingId({ code }: { code: string }) {
  const [status, setStatus] = useState<"idle" | "copying" | "copied" | "failed">("idle");
  useEffect(() => {
    if (status !== "copied" && status !== "failed") return;
    const timer = setTimeout(() => setStatus("idle"), status === "copied" ? 2000 : 10000);
    return () => clearTimeout(timer);
  }, [status]);
  async function copy() {
    setStatus("copying");
    try {
      await navigator.clipboard.writeText(code);
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
  }
  const Icon = status === "copied" ? Check : Copy;
  return (
    <>
      <Bubble
        type="button"
        className="btn copy-meeting"
        aria-label="Copy meeting ID"
        title="Copy meeting ID"
        disabled={status === "copying"}
        onClick={copy}
      >
        <Icon className="i s" aria-hidden="true" />
        <span>Copy meeting ID</span>
      </Bubble>
      <span className="meeting-feedback" role="status">
        {status === "copied" ? "Meeting ID copied" : null}
        {status === "failed" ? (
          <>
            Couldn't copy. Select the ID
            <input
              aria-label="Meeting ID"
              value={code}
              readOnly
              onFocus={(event) => event.currentTarget.select()}
              onClick={(event) => event.currentTarget.select()}
            />
          </>
        ) : null}
      </span>
    </>
  );
}

export function MeetingStrip({ s }: { s: BotState }) {
  const now = useNow(15_000);
  const { state } = useChitti();
  const meeting = s.meeting;
  if (!meeting) return null;
  const name = botName(s.bot);
  const live = meeting.status === "live";
  const code = liveMeetingCode(s, state.cards);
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
      {code ? <CopyMeetingId key={meeting.id} code={code} /> : null}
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
