import { avatarFace, workingFace } from "@chitti/core/avatar.logic";
import { botName } from "@chitti/core/bots.logic";
import { activity, andList, handoffLine } from "@chitti/core/chat.logic";
import { type Did, lasted, stepRows } from "@chitti/core/chatRows.logic";
import { sameBotPair } from "@chitti/core/handoffs.logic";
import { countLine, type JobReason, jobView, liveList, nowLine, reasons, resultLine } from "@chitti/core/jobList.logic";
import type { BotState, JobItem, JobList, NoteHandoff, Step } from "@chitti/core/protocol";
import { clock } from "@chitti/core/today.logic";
import { ChevronRight } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { navigate } from "../../lib/router";
import { client, useChitti, useNow } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { Markdown } from "../../ui/Markdown";
import { seeScreen } from "../screen/screenStore";

const SHOWN = 20;

function Steps({ steps }: { steps: readonly Step[] }) {
  const [all, setAll] = useState(false);
  const rows = stepRows(steps);
  const earlier = all ? 0 : Math.max(0, rows.length - SHOWN);
  return (
    <>
      {earlier ? (
        <button type="button" className="wk" onClick={() => setAll(true)}>
          Show {earlier} earlier
        </button>
      ) : null}
      {rows.slice(earlier).map((row, i) => (
        <div key={i}>
          <span>{row.count > 1 ? `${row.title}, ${row.count} times` : row.title}</span>
          <time>{clock(row.at)}</time>
        </div>
      ))}
    </>
  );
}

export function HandoffNote({ handoff }: { handoff: NoteHandoff }) {
  const { state } = useChitti();
  const [open, setOpen] = useState(false);
  const record = state.handoffs[handoff.id];
  const other = record && sameBotPair(state, record) ? state.bots[handoff.with]?.bot : undefined;
  const name = other ? botName(other) : handoff.name;
  const line = handoffLine(handoff, name);
  return (
    <>
      <button type="button" className="ev" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>
          {line.lead} <b>{name}</b> {line.tail}
        </span>
        <ChevronRight className="i s" aria-hidden />
      </button>
      {open && record ? (
        <div className="evbody">
          <Markdown text={record.task} botId={record.from} />
          <hr />
          {record.answer ? <Markdown text={record.answer} botId={record.to} /> : <p>{line.wait}</p>}
          {other ? (
            <button type="button" className="sb" onClick={() => navigate({ name: "bot", botId: handoff.with })}>
              Open {name}
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

function Fold({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="wk fold-row" aria-expanded={open} onClick={() => setOpen(!open)}>
        {label}
        <ChevronRight className="i s" aria-hidden />
      </button>
      {open ? children : null}
    </>
  );
}

function Names({ label, items }: { label: string; items: readonly JobItem[] }) {
  if (!items.length) return null;
  return (
    <Fold label={label}>
      <p className="names">{items.map(({ name }) => name).join(", ")}</p>
    </Fold>
  );
}

const reasonLine = (list: JobList, { why, items }: JobReason) => `${items.length} not ${list.verb}: ${why}`;

function JobItems({ list, s }: { list: JobList; s: BotState }) {
  const { state } = useChitti();
  const now = useNow();
  const view = jobView(list, state.cards);
  return (
    <>
      {view.now.map((item) => (
        <div key={item.name} className="on">
          <span>
            {item.name}
            {s.works?.some(({ id }) => id === item.workId) ? ", with a helper" : ""}
          </span>
          <time>{lasted(now - item.startedAt!)}</time>
        </div>
      ))}
      {view.waiting.length ? (
        <div>
          <span>{andList(view.waiting.map(({ name }) => name))}</span>
          <time>Waiting for you</time>
        </div>
      ) : null}
      <Names label={`${view.left.length} left`} items={view.left} />
      <Names label={`${view.done.length} ${list.verb}`} items={view.done} />
      {reasons(view.notDone).map((reason) => (
        <Names key={reason.why} label={reasonLine(list, reason)} items={reason.items} />
      ))}
    </>
  );
}

export function ListResult({ list, s }: { list: JobList; s: BotState }) {
  const { state } = useChitti();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="ev" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>
          <b>{list.title}</b> {resultLine(list, state.cards)}
        </span>
        <ChevronRight className="i s" aria-hidden />
      </button>
      {open ? (
        <div className="steps did">
          <JobItems list={list} s={s} />
        </div>
      ) : null}
    </>
  );
}

export function DidPanel({ did }: { did: Did }) {
  return (
    <>
      <Steps steps={did.steps} />
      {did.handoffs.map((handoff) => (
        <HandoffNote key={handoff.id} handoff={handoff} />
      ))}
    </>
  );
}

export function WorkLine({ s, did, streaming }: { s: BotState; did: Did; streaming: boolean }) {
  const { state } = useChitti();
  const now = useNow();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const body = useRef<HTMLDivElement>(null);
  const { id: botId } = s.bot;
  const helpers = s.works ?? [];
  useEffect(() => {
    if (open) body.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [open]);
  const list = s.bot.paused ? undefined : liveList(s);
  const doing = activity(s, false) ?? (s.queue?.length ? "Waiting to start" : list ? "Working" : null);
  if (!doing || (streaming && !open && !list))
    return (
      <div className="live-line">
        <Avatar bot={s.bot} face={doing ? workingFace(s) : avatarFace(s)} size={26} />
      </div>
    );
  const words = s.bot.paused ? `${botName(s.bot)} is paused` : doing.replace(/…$/, "");
  const stop = async (command: Parameters<typeof client.send>[0]) => {
    const receipt = await client.send(command);
    setError(receipt.ok ? "" : receipt.error);
  };
  return (
    <>
      <button type="button" className="live-line" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Avatar bot={s.bot} face={s.bot.paused ? "resting" : workingFace(s)} size={26} />
        {list ? (
          <span className="job-rows" role="status">
            <b>{countLine(list, state.cards)}</b>
            <small>{nowLine(list, state.cards, now) || words}</small>
          </span>
        ) : (
          <span className={s.bot.paused ? "ell" : "ell shimmer"} role="status">
            {words}
          </span>
        )}
      </button>
      {open ? (
        <div className="steps" ref={body}>
          {list ? <JobItems list={list} s={s} /> : null}
          {list && did.steps.length ? (
            <Fold label="What it did">
              <DidPanel did={did} />
            </Fold>
          ) : (
            <DidPanel did={did} />
          )}
          {helpers.map((work) => (
            <div key={work.id} className="hp">
              <Avatar bot={s.bot} face="working" size={22} />
              <span>
                {work.label || work.task.split("\n", 1)[0]}
                <small>{work.stopping ? "Stopping" : lasted(now - work.startedAt)}</small>
              </span>
              {work.stopping ? null : (
                <button
                  type="button"
                  className="sb"
                  aria-label={`Stop ${work.label || "this helper"}`}
                  onClick={() => stop({ type: "work.stop", botId, workId: work.id, revision: work.revision ?? 0 })}
                >
                  Stop
                </button>
              )}
            </div>
          ))}
          <p className="ac">
            <button type="button" className="sb" onClick={() => seeScreen(botId)}>
              See its screen
            </button>
            {s.turn || helpers.length || s.queue?.length ? (
              <button type="button" className="sb" onClick={() => stop({ type: "turn.stop", botId })}>
                Stop
              </button>
            ) : null}
          </p>
          {error ? <p role="alert">{error}</p> : null}
        </div>
      ) : null}
    </>
  );
}
