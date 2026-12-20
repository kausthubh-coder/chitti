import { botName } from "@chitti/core/bots.logic";
import { type Conversation, conversations, dayLabel } from "@chitti/core/voice.logic";
import { AudioLines, Check, ChevronRight, Phone, PhoneMissed } from "lucide-react";
import { useId, useState } from "react";
import { navigate } from "../../lib/router";
import { useChitti } from "../../lib/store";
import "./voice.css";
import { useCallSession } from "../call/CallLayer";
import { calls } from "../call/callSession";

const SHOWN = 5;
const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

function Row({
  entry,
  name,
  open,
  onToggle,
  canCall,
  botId,
}: {
  entry: Conversation;
  name: string;
  open: boolean;
  onToggle: () => void;
  canCall: boolean;
  botId: string;
}) {
  const body = useId();
  const Icon = entry.kind === "assistant" ? AudioLines : entry.missed ? PhoneMissed : Phone;
  return (
    <li className={`vh-row${entry.missed ? " missed" : ""}${entry.live ? " live" : ""}`}>
      <button type="button" className="vh-head" aria-expanded={open} aria-controls={body} onClick={onToggle}>
        <span className="vh-ico">
          <Icon className="i s" aria-hidden />
        </span>
        <span className="grow">
          <b>
            {entry.title}
            {entry.live ? <span className="vh-now">Now</span> : null}
          </b>
          <span>
            {dayLabel(entry.at, Date.now())}, {time(entry.at)}
            {entry.preview ? ` · ${entry.preview}` : ""}
          </span>
        </span>
        <ChevronRight className="i s chev" aria-hidden />
      </button>
      {open ? (
        <div id={body} className="vh-body">
          {entry.lines.length ? (
            <ol className="vh-lines">
              {entry.lines.map((line, i) => (
                <li key={i} className={line.role === "you" ? "you" : undefined}>
                  <b>{line.role === "you" ? "You" : name}</b>
                  {line.text}
                </li>
              ))}
            </ol>
          ) : (
            <p className="meta">Nothing was said on this call.</p>
          )}
          {entry.done.length ? (
            <ul className="vh-done" aria-label="Done on this call">
              {entry.done.map((d, i) => (
                <li key={i}>
                  <Check className="i s" aria-hidden />
                  {d}
                </li>
              ))}
            </ul>
          ) : null}
          {entry.canCallBack && canCall ? (
            <button type="button" className="btn ghost vh-callback" onClick={() => calls.start(botId)}>
              <Phone className="i s" aria-hidden />
              Call back
            </button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

export function CallHistory({ botId }: { botId: string }) {
  const { state, status } = useChitti();
  const session = useCallSession();
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const s = state.bots[botId];
  if (!s) return null;
  const name = botName(s.bot);
  const list = conversations(s.items, name);
  const busy = session.phase === "connecting" || session.phase === "live";
  const here = busy && session.botId === botId;
  const canCall = !busy && status === "online";
  const shown = all ? list : list.slice(0, SHOWN);
  return (
    <section className="sec voice-history" aria-label="Calls and assistant">
      <h3>Calls and assistant</h3>
      {here ? (
        <button
          type="button"
          className="vh-return"
          onClick={() => {
            calls.minimize(false);
            navigate({ name: "bot", botId });
          }}
        >
          <Phone className="i s" aria-hidden />
          <span className="grow">On a call with {name}</span>
          Return to call
        </button>
      ) : null}
      {list.length ? (
        <ul className="panel vh-list">
          {shown.map((entry) => (
            <Row
              key={entry.id}
              entry={entry}
              name={name}
              botId={botId}
              canCall={canCall}
              open={open === entry.id}
              onToggle={() => setOpen(open === entry.id ? null : entry.id)}
            />
          ))}
        </ul>
      ) : (
        <p className="vh-empty">
          No calls yet. Calls with {name} and what you ask it through the phone assistant show up here with their
          transcripts.
        </p>
      )}
      <div className="vh-acts">
        {list.length > SHOWN ? (
          <button type="button" className="btn ghost" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? "Show fewer" : `Show all ${list.length}`}
          </button>
        ) : null}
        {canCall ? (
          <button type="button" className="btn ghost" onClick={() => calls.start(botId)}>
            <Phone className="i s" aria-hidden />
            Call {name}
          </button>
        ) : null}
      </div>
    </section>
  );
}
