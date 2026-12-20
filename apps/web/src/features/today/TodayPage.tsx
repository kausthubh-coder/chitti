import { type AvatarFace, workingFace } from "@chitti/core/avatar.logic";
import { botName, nameOf, primaryBot } from "@chitti/core/bots.logic";
import type { AppState, BotState } from "@chitti/core/protocol";
import {
  accountLine,
  accountProblemTitle,
  calmLine,
  clock,
  dayLabel,
  failedRunLine,
  type TodayAccount,
  type TodayCard,
  type TodayEntry,
  type TodayFailedRun,
  todayOf,
  type UpcomingRoutine,
  upcomingLabel,
  type WorkingBot,
  workingMeta,
} from "@chitti/core/today.logic";
import { Bell, ChevronRight, X } from "lucide-react";
import { useState } from "react";
import { navigate } from "../../lib/router";
import { client, useChitti, useNow } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { Brand } from "../../ui/Brand";
import { Bubble } from "../../ui/bubbles";
import { Card } from "../chat/Cards";
import { JobSheet } from "./JobSheet";
import "./today.css";

function BotFace({
  state,
  botId,
  size,
  face,
}: {
  state: AppState;
  botId: string;
  size: number;
  face: (s: BotState) => AvatarFace;
}) {
  const s = state.bots[botId];
  if (!s) return null;
  return <Avatar bot={s.bot} face={face(s)} size={size} dot={false} />;
}

function OpenChat({ botId }: { botId: string }) {
  return (
    <Bubble type="button" className="btn ghost press" onClick={() => navigate({ name: "bot", botId })}>
      Open chat
    </Bubble>
  );
}

function CardEntry({ entry, phone }: { entry: TodayCard; phone: boolean }) {
  const { state } = useChitti();
  const takeOver = entry.item.card.type === "blocked";
  const openInActs = entry.item.card.type === "approval";
  return (
    <div className={`titem${takeOver ? " bare" : ""}`}>
      {takeOver ? null : (
        <div className="thead">
          <BotFace state={state} botId={entry.botId} size={26} face={() => "need"} />
          <b>{nameOf(state, entry.botId)}</b>
          <span className="meta">asked {clock(entry.item.at)}</span>
          {entry.remindedAt ? (
            <span className="tag">
              <Bell className="i" />
              Reminded {clock(entry.remindedAt)}
            </span>
          ) : null}
          {phone || openInActs ? null : (
            <span className="thopen">
              <OpenChat botId={entry.botId} />
            </span>
          )}
        </div>
      )}
      <Card item={entry.item} working />
      {phone || !openInActs ? null : (
        <span className="topen">
          <OpenChat botId={entry.botId} />
        </span>
      )}
    </div>
  );
}

function FailedEntry({ entry }: { entry: TodayFailedRun }) {
  const { state } = useChitti();
  const [error, setError] = useState<string | null>(null);
  const run = entry.run;
  const send = async (command: Parameters<typeof client.send>[0]) => {
    setError(null);
    const receipt = await client.send(command);
    if (!receipt.ok) setError(receipt.error);
  };
  return (
    <div className="titem row">
      <span className="failface">
        <BotFace state={state} botId={entry.botId} size={36} face={() => "resting"} />
        <span className="x">
          <X className="i" />
        </span>
      </span>
      <div className="grow">
        <b className="tt">{run.kind === "routine" ? `↻ ${entry.title}` : entry.title}</b>
        <p className="tl">{failedRunLine(state, run)}</p>
        <div className="acts">
          {run.kind === "routine" ? (
            <Bubble
              type="button"
              className="btn press"
              onClick={() => send({ type: "routine.run", routineId: run.routineId })}
            >
              Run now
            </Bubble>
          ) : null}
          <OpenChat botId={entry.botId} />
          <Bubble
            type="button"
            className="btn ghost press"
            onClick={() => send({ type: "run.dismiss", runId: run.id })}
          >
            Dismiss
          </Bubble>
        </div>
        {error ? <p className="err">{error}</p> : null}
      </div>
    </div>
  );
}

function AccountEntry({ entry }: { entry: TodayAccount }) {
  const { state } = useChitti();
  return (
    <div className="titem row">
      <Brand name={entry.app} />
      <div className="grow">
        <b className="tt">{accountProblemTitle(entry)}</b>
        <p className="tl">{accountLine(state, entry)}</p>
        <div className="acts">
          <a
            className="btn pri press"
            href={`/api/connections/reconnect/${entry.app}/${entry.account}`}
            target="_blank"
            rel="noreferrer"
          >
            Reconnect
          </a>
          <Bubble type="button" className="btn ghost press" onClick={() => navigate({ name: "connections" })}>
            Connections
          </Bubble>
        </div>
      </div>
    </div>
  );
}

function Entry({ entry, phone }: { entry: TodayEntry; phone: boolean }) {
  if (entry.kind === "card") return <CardEntry entry={entry} phone={phone} />;
  if (entry.kind === "failed") return <FailedEntry entry={entry} />;
  return <AccountEntry entry={entry} />;
}

function Group({
  title,
  entries,
  phone,
  need = false,
}: {
  title: string;
  entries: TodayEntry[];
  phone: boolean;
  need?: boolean;
}) {
  if (!entries.length) return null;
  return (
    <section className="tgroup">
      <h3 className="tsec">
        <span className={need ? "need" : undefined}>{title}</span>
        <span className="c">{entries.length}</span>
      </h3>
      {entries.map((entry) => (
        <Entry key={entry.key} entry={entry} phone={phone} />
      ))}
    </section>
  );
}

function Working({ working, onOpen }: { working: WorkingBot[]; onOpen: (botId: string) => void }) {
  const { state } = useChitti();
  const now = useNow(15_000);
  if (!working.length) return null;
  return (
    <section className="tgroup">
      <h3 className="tsec">
        <span>Working now</span>
        <span className="c">{working.length}</span>
      </h3>
      <div className="tlist">
        {working.map((w) => (
          <button key={w.botId} type="button" className="twork" onClick={() => onOpen(w.botId)}>
            <span className="wface">
              <BotFace state={state} botId={w.botId} size={36} face={(s) => (w.waiting ? "need" : workingFace(s))} />
              <i className={w.waiting ? "need" : "ok"} />
            </span>
            <span className="grow">
              <span className="wname">
                <b>{nameOf(state, w.botId)}</b>
                {w.label ? <span className="chip">{w.label}</span> : null}
              </span>
              <span className={`wline${w.waiting ? " need" : ""}`}>{w.line}</span>
              <span className="meta">{workingMeta(w, now)}</span>
            </span>
            <ChevronRight className="i s chev" />
          </button>
        ))}
      </div>
    </section>
  );
}

function ComingUp({ upcoming }: { upcoming: UpcomingRoutine[] }) {
  const { state } = useChitti();
  const now = useNow();
  if (!upcoming.length) return null;
  return (
    <section className="tgroup">
      <h3 className="tsec">
        <span>Coming up</span>
      </h3>
      <div className="tlist">
        {upcoming.map((r) => (
          <div key={r.routineId} className="tnext">
            <BotFace state={state} botId={r.botId} size={28} face={() => "resting"} />
            <span className="grow">
              <span className="nt">↻ {r.title}</span>
              <span className="meta">
                {nameOf(state, r.botId)} · {upcomingLabel(r.upcoming, now)}
              </span>
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

function Calm({ working }: { working: WorkingBot[] }) {
  const { state } = useChitti();
  const busy = new Set(working.map((w) => w.botId));
  return (
    <div className="tcalm">
      <div className="faces">
        {Object.values(state.bots).map((s) => (
          <Avatar
            key={s.bot.id}
            bot={s.bot}
            face={busy.has(s.bot.id) ? workingFace(s) : "resting"}
            size={44}
            dot={false}
          />
        ))}
      </div>
      <b>Nothing needs you</b>
      <p>{calmLine(state, working)}</p>
    </div>
  );
}

export function TodayPage({ phone }: { phone: boolean }) {
  const { state } = useChitti();
  const now = useNow();
  const [job, setJob] = useState<string | null>(null);
  const today = todayOf(state);
  const calm = today.count === 0;
  const primary = primaryBot(state)?.bot;
  const waiting = (
    <>
      <Group title="Needs you now" entries={today.now} phone={phone} need />
      <Group title="Approve" entries={today.approve} phone={phone} />
      <Group title="Fix" entries={today.fix} phone={phone} />
    </>
  );
  const side = (
    <>
      <Working working={today.working} onOpen={setJob} />
      <ComingUp upcoming={today.upcoming} />
    </>
  );
  const head = (
    <header className="thero">
      <h1>Today</h1>
      <span>{dayLabel(now)}</span>
      {primary ? (
        <button
          className="btn ghost primary-link"
          type="button"
          onClick={() => navigate({ name: "bot", botId: primary.id })}
        >
          <span className="meta">Primary</span>
          <b>{botName(primary)}</b>
        </button>
      ) : null}
    </header>
  );
  const sheet = job ? <JobSheet botId={job} phone={phone} onClose={() => setJob(null)} /> : null;
  if (phone)
    return (
      <div className="pscreen tabbed today">
        <div className="sbar-space" />
        <div className="scroll">
          <div className="tpage">
            {head}
            {calm ? <Calm working={today.working} /> : waiting}
            {side}
          </div>
        </div>
        {sheet}
      </div>
    );
  return (
    <div className="col today">
      <div className="scroll">
        <div className="tpage">
          {head}
          <div className="tcols">
            <div>{calm ? <Calm working={today.working} /> : waiting}</div>
            <div>{side}</div>
          </div>
        </div>
      </div>
      {sheet}
    </div>
  );
}
