import { nameOf } from "@chitti/core/bots.logic";
import { callLength, callParts, callTitle } from "@chitti/core/call.logic";
import type { ChatItemOf } from "@chitti/core/protocol";
import { ChevronDown, Phone, PhoneMissed, PhoneOff } from "lucide-react";
import { useState } from "react";
import { useChitti } from "../../lib/store";
import { calls } from "./callSession";
import "./call.css";

const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

export function CallItem({ item }: { item: ChatItemOf<"call"> }) {
  const [open, setOpen] = useState(false);
  const { state } = useChitti();
  const name = nameOf(state, item.botId);
  const missed = item.status === "missed" || item.status === "declined";
  const failed = item.status === "failed";
  const ended = item.status === "ended";
  const Icon = missed ? PhoneMissed : failed ? PhoneOff : Phone;
  const who = item.from === "bot" ? `${name} called you` : `You called ${name}`;
  return (
    <section
      id={`call-${item.id}`}
      className={`callitem${missed || failed ? " missed" : ""}`}
      aria-label={callTitle(item, name)}
    >
      <header>
        <Icon className="i s" aria-hidden="true" />
        <b>{ended ? "Voice call" : callTitle(item, name)}</b>
        {ended ? <span>{callLength(item)}</span> : null}
      </header>
      <p>
        {item.reason && missed ? item.reason : item.status === "missed" ? `${name} tried calling` : who} at{" "}
        {time(item.at)}
      </p>
      {ended && item.summary?.gist ? <p className="callgist">{item.summary.gist}</p> : null}
      {ended
        ? callParts(item).map((part) => (
            <div key={part.label} className={`callpart${part.label === "Still open" ? " open" : ""}`}>
              <h4>{part.label}</h4>
              <ul>
                {part.lines.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            </div>
          ))
        : null}
      {item.lines.length ? (
        <button type="button" className="callmore" onClick={() => setOpen(!open)} aria-expanded={open}>
          Transcript
          <ChevronDown className="i s" aria-hidden="true" />
        </button>
      ) : null}
      {open ? (
        <ol>
          {item.lines.map((line, i) => (
            <li key={i} className={line.role === "you" ? "mine" : "theirs"}>
              <span className="sr-only">{line.role === "you" ? "You: " : `${name}: `}</span>
              {line.text}
            </li>
          ))}
        </ol>
      ) : null}
      {missed || failed ? (
        <button type="button" className="callagain" onClick={() => calls.start(item.botId)}>
          Call back
        </button>
      ) : null}
    </section>
  );
}
