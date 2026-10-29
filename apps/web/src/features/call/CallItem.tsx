import { nameOf } from "@chitti/core/bots.logic";
import type { ChatItemOf } from "@chitti/core/protocol";
import { Check, Phone, PhoneMissed, PhoneOff } from "lucide-react";
import { useState } from "react";
import { useChitti } from "../../lib/store";
import { useCallSession } from "./CallLayer";
import { calls } from "./callSession";

const minutes = (ms: number) => {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.round(s / 60)} min`;
};

const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

export function CallItem({ item }: { item: ChatItemOf<"call"> }) {
  const [open, setOpen] = useState(false);
  const session = useCallSession();
  const { state } = useChitti();
  const name = nameOf(state, item.botId);
  const missed = item.status === "missed" || item.status === "declined";
  const who = item.from === "bot" ? `${name} called you` : `You called ${name}`;
  const title =
    item.status === "ringing"
      ? item.from === "bot"
        ? `${name} is calling`
        : "Calling…"
      : item.status === "live"
        ? "On a call"
        : item.status === "missed"
          ? "Missed call"
          : item.status === "declined"
            ? "Declined call"
            : item.status === "failed"
              ? "Call didn't connect"
              : `Call · ${item.answeredAt && item.endedAt ? minutes(item.endedAt - item.answeredAt) : "0 s"}`;
  const busy = session.phase === "connecting" || session.phase === "live";
  return (
    <div className={`callitem${missed || item.status === "failed" ? " missed" : ""}`}>
      <div className="h">
        <span className="ico">
          {missed ? (
            <PhoneMissed className="i s" />
          ) : item.status === "failed" ? (
            <PhoneOff className="i s" />
          ) : (
            <Phone className="i s" />
          )}
        </span>
        {title}
      </div>
      <div className="sub">
        {item.status === "missed" ? `${name} tried calling at ${time(item.at)}` : `${who} at ${time(item.at)}`}
      </div>
      {item.reason && missed ? <div className="why">“{item.reason}”</div> : null}
      {item.done.length ? (
        <div className="did">
          {item.done.map((d, i) => (
            <span key={i}>
              <Check className="i s" />
              {d}
            </span>
          ))}
        </div>
      ) : null}
      {open && item.lines.length ? (
        <ol className="transcript">
          {item.lines.map((l, i) => (
            <li key={i}>
              <b>{l.role === "you" ? "You" : name}</b> {l.text}
            </li>
          ))}
        </ol>
      ) : null}
      <div className="lnk">
        {item.lines.length ? (
          <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
            {open ? "Hide transcript" : "Transcript"}
          </button>
        ) : null}
        {item.status !== "ringing" && item.status !== "live" ? (
          <button type="button" onClick={() => calls.start(item.botId)} disabled={busy}>
            Call back
          </button>
        ) : null}
      </div>
    </div>
  );
}
