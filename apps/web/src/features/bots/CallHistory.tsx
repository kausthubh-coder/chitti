import { botName } from "@chitti/core/bots.logic";
import { callHistoryPath, readCallPage } from "@chitti/core/callHistory";
import type { CallHistoryPage } from "@chitti/core/protocol";
import { type Conversation, conversations, dayLabel } from "@chitti/core/voice.logic";
import { AudioLines, Check, ChevronRight, Phone, PhoneMissed } from "lucide-react";
import { useCallback, useId, useState } from "react";
import { navigate } from "../../lib/router";
import { useChitti } from "../../lib/store";
import { useRestView } from "../../lib/useRestView";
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

export function CallHistory({ botId, createdSeq }: { botId: string; createdSeq?: number }) {
  const { state, status } = useChitti();
  const session = useCallSession();
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [earlier, setEarlier] = useState<CallHistoryPage | null>(null);
  const load = useCallback(
    (request: (path: string) => Promise<Response>, path: string) => readCallPage(request, path, earlier),
    [earlier],
  );
  const { data, failed, loading, retry } = useRestView(null, callHistoryPath(botId, createdSeq ?? 0), load);
  const s = state.bots[botId];
  if (!s) return null;
  const name = botName(s.bot);
  const list = conversations(s.items, name, data?.createdSeq === createdSeq ? data?.records : []);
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
      ) : failed || loading || data?.next ? null : (
        <p className="vh-empty">
          No calls yet. Calls with {name} and what you ask it through the phone assistant show up here with their
          transcripts.
        </p>
      )}
      <div className="vh-acts">
        {list.length > SHOWN ? (
          <button type="button" className="btn ghost" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? "Show fewer" : data?.next ? "Show more" : `Show all ${list.length}`}
          </button>
        ) : null}
        {failed ? (
          <button type="button" className="btn ghost" onClick={retry}>
            Retry call history
          </button>
        ) : loading ? (
          <span role="status" className="vh-empty">
            Loading calls…
          </span>
        ) : data?.next && (all || list.length <= SHOWN) ? (
          <button
            type="button"
            className="btn ghost"
            onClick={() => {
              setAll(true);
              setEarlier(data);
            }}
          >
            Older calls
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
