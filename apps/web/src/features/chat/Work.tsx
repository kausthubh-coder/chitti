import { workingFace } from "@chitti/core/avatar.logic";
import { botName } from "@chitti/core/bots.logic";
import { activity } from "@chitti/core/chat.logic";
import { lasted, stepRows } from "@chitti/core/chatRows.logic";
import type { BotState, Step } from "@chitti/core/protocol";
import { clock } from "@chitti/core/today.logic";
import { ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { client, useNow } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { seeScreen } from "../screen/screenStore";

const OPEN_STEPS = "chitti-open-steps";
export const openSteps = () => dispatchEvent(new Event(OPEN_STEPS));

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

export function Worked({ steps, ms }: { steps: readonly Step[]; ms: number }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="wk" aria-expanded={open} onClick={() => setOpen(!open)}>
        Worked {lasted(ms)}
        <ChevronRight className="i s" aria-hidden />
      </button>
      {open ? (
        <div className="steps">
          <Steps steps={steps} />
        </div>
      ) : null}
    </>
  );
}

export function WorkLine({ s, steps, streaming }: { s: BotState; steps: readonly Step[]; streaming: boolean }) {
  const now = useNow();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const body = useRef<HTMLDivElement>(null);
  const { id: botId } = s.bot;
  const helpers = s.works ?? [];
  useEffect(() => {
    const show = () => setOpen(true);
    addEventListener(OPEN_STEPS, show);
    return () => removeEventListener(OPEN_STEPS, show);
  }, []);
  useEffect(() => {
    if (open) body.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [open]);
  const doing = activity(s, false) ?? (s.queue?.length ? "Waiting to start" : null);
  if (!doing || (streaming && !open)) return null;
  const words = s.bot.paused ? `${botName(s.bot)} is paused` : doing.replace(/…$/, "");
  const since = s.turn?.startedAt ?? helpers[0]?.startedAt;
  const stop = async (command: Parameters<typeof client.send>[0]) => {
    const receipt = await client.send(command);
    setError(receipt.ok ? "" : receipt.error);
  };
  return (
    <>
      <button type="button" className="live-line" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Avatar bot={s.bot} face={s.bot.paused ? "resting" : workingFace(s)} size={24} dot={false} />
        <span className={s.bot.paused ? "ell" : "ell shimmer"} role="status">
          {words}
        </span>
        {since && now - since >= 60_000 ? <span className="x">{lasted(now - since)}</span> : null}
        <ChevronRight className="i s" aria-hidden />
      </button>
      {open ? (
        <div className="steps" ref={body}>
          <Steps steps={steps} />
          {helpers.map((work) => (
            <div key={work.id} className="hp">
              <Avatar bot={s.bot} face="working" size={22} dot={false} />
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
