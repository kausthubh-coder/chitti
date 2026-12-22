import { nameOf } from "@chitti/core/bots.logic";
import { voiceSession } from "@chitti/core/call.logic";
import type { ChatItemOf } from "@chitti/core/protocol";
import { AudioLines, Check, ChevronDown } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useChitti } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";

const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

export function VoiceItem({ item }: { item: ChatItemOf<"call"> }) {
  const [open, setOpen] = useState(false);
  const { state } = useChitti();
  const body = useId();
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) card.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [open]);
  const session = voiceSession(item);
  if (!session) return null;
  const name = nameOf(state, item.botId);
  const bot = state.bots[item.botId]?.bot;
  return (
    <div id={`call-${item.id}`} ref={card} className={`voiceitem${open ? " open" : ""}${session.live ? " live" : ""}`}>
      <button type="button" className="h" aria-expanded={open} aria-controls={body} onClick={() => setOpen(!open)}>
        {bot ? <Avatar bot={bot} face={session.live ? "listening" : "resting"} size={30} dot={false} /> : null}
        <span className="t">
          <b>{session.live ? `Talking to ${name}` : `Talked to ${name}`}</b>
          <small>
            <AudioLines className="i s" aria-hidden="true" />
            Voice · {time(item.at)}
            {session.live ? null : ` · ${session.lines.length} ${session.lines.length === 1 ? "line" : "lines"}`}
          </small>
        </span>
        <ChevronDown className="i s chev" aria-hidden="true" />
      </button>
      <div id={body}>
        {open ? (
          <ol className="lines">
            {session.lines.map((l, i) => (
              <li key={i} className={l.role === "you" ? "me" : undefined}>
                <span className="sr">{l.role === "you" ? "You: " : `${name}: `}</span>
                {l.text}
              </li>
            ))}
          </ol>
        ) : (
          <div className="last">
            <p className="ask">{session.asked}</p>
            {session.answer ? <p className="ans">{session.answer}</p> : null}
          </div>
        )}
        {item.done.length ? (
          <div className="did">
            {item.done.map((d, i) => (
              <span key={i}>
                <Check className="i s" aria-hidden="true" />
                {d}
              </span>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}
