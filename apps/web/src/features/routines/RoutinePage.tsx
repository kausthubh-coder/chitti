import type { Routine, RoutineRun, Schedule, Trigger, WebhookProvider } from "@chitti/core/protocol";
import { RoutineRuns, WebhookDetails } from "@chitti/core/protocol";
import {
  dayAndTime,
  everyOptions,
  hasEnded,
  nextLine,
  runResult,
  scheduleOf,
  toggleDay,
  weekFrom,
} from "@chitti/core/routineView.logic";
import { describeTrigger } from "@chitti/core/schedule.logic";
import { isWatch, watchProblem, watchStopReason } from "@chitti/core/signals.logic";
import { Bell, Calendar, ChevronDown, type LucideIcon, Mail, Pause, Play, Zap } from "lucide-react";
import { useEffect, useState } from "react";
import { useChitti, useNow } from "../../lib/store";
import { useSave } from "../../lib/useSave";
import { ActRow, Alert, Group, PickRow, Problem, Row } from "../../ui/kit";
import { WriteCard } from "../../ui/WriteCard";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export const triggerIcon = ({ kind }: Trigger): LucideIcon =>
  kind === "gmail" ? Mail : kind === "phone.notification" ? Bell : kind === "webhook" ? Zap : Calendar;

export function RoutinePage({ routine, onGone }: { routine: Routine; onGone: () => void }) {
  const { state } = useChitti();
  const { off, busy, problem, save } = useSave();
  const [deleting, setDeleting] = useState(false);
  const update = (patch: { title?: string; prompt?: string; schedule?: Trigger; enabled?: boolean }) =>
    save({ type: "routine.update", routineId: routine.id, patch });
  const timed = scheduleOf(routine);
  const ended = hasEnded(routine);
  const stopped = routine.enabled
    ? watchStopReason(state, routine.botId, state.bots[routine.botId]?.bot.apps ?? [], routine.schedule)
    : null;
  return (
    <>
      <WriteCard label="Name" text={routine.title} max={80} oneLine required onSave={(title) => update({ title })} />
      <WriteCard
        label="What it does"
        text={routine.prompt}
        max={2000}
        required
        onSave={(prompt) => update({ prompt })}
      />
      {timed ? (
        <When routine={routine} schedule={timed} off={off} onSave={(schedule) => update({ schedule })} />
      ) : (
        <Group label="When">
          <Row
            icon={triggerIcon(routine.schedule)}
            title={describeTrigger(routine.schedule)}
            sub={stopped ? undefined : routine.enabled ? undefined : "Paused"}
            bad={stopped?.text}
          />
        </Group>
      )}
      {isWatch(routine.schedule) ? (
        <Watch watch={routine.schedule} onSave={(schedule) => update({ schedule })} />
      ) : null}
      {routine.schedule.kind === "webhook" ? <Webhook routine={routine} /> : null}
      <Problem>{problem}</Problem>
      <LastRuns routine={routine} />
      <div className={`kbigrow${timed && !ended ? " two" : ""}`}>
        {ended ? null : (
          <button
            type="button"
            className="kbig quiet"
            disabled={off}
            onClick={() => update({ enabled: !routine.enabled })}
          >
            {routine.enabled ? <Pause className="i" aria-hidden /> : <Play className="i" aria-hidden />}
            {routine.enabled ? "Pause" : "Turn on"}
          </button>
        )}
        {timed ? (
          <button
            type="button"
            className="kbig"
            disabled={off}
            onClick={() => save({ type: "routine.run", routineId: routine.id })}
          >
            Run now
          </button>
        ) : null}
      </div>
      <button type="button" className="quietbtn danger" onClick={() => setDeleting(true)}>
        Delete routine
      </button>
      {deleting ? (
        <Alert
          title={`Delete ${routine.title}?`}
          act="Delete"
          danger
          busy={busy}
          problem={problem}
          onClose={() => setDeleting(false)}
          onAct={async () => {
            if (await save({ type: "routine.remove", routineId: routine.id })) onGone();
          }}
        >
          It stops running. This can't be undone.
        </Alert>
      ) : null}
    </>
  );
}

function When({
  routine,
  schedule,
  off,
  onSave,
}: {
  routine: Routine;
  schedule: Schedule;
  off: boolean;
  onSave: (schedule: Schedule) => void;
}) {
  const now = useNow(60_000);
  const [open, setOpen] = useState(false);
  return (
    <Group
      label="When"
      help={
        open
          ? `${routine.enabled ? `${nextLine(routine, now).replace(/\.$/, "")}. ` : ""}Changes save as you make them.`
          : undefined
      }
    >
      <button
        type="button"
        className={`gr ico${open ? " unfold" : ""}`}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Calendar className="i" aria-hidden />
        <span className="rt">
          <b>{describeTrigger(schedule)}</b>
          <small>{nextLine(routine, now)}</small>
        </span>
        <ChevronDown className="i go" aria-hidden />
      </button>
      {open ? (
        <>
          {schedule.kind === "weekly" ? (
            <fieldset className="days" disabled={off}>
              <legend className="sr">Days</legend>
              {DAYS.map((name, day) => (
                <button
                  key={name}
                  type="button"
                  aria-label={name}
                  aria-pressed={schedule.days.includes(day)}
                  onClick={() => onSave(toggleDay(schedule, day))}
                >
                  {name[0]}
                </button>
              ))}
            </fieldset>
          ) : schedule.kind === "monthly" ? (
            <PickRow
              title="Day of the month"
              name="Day of the month"
              options={Array.from({ length: 28 }, (_, i) => ({ value: `${i + 1}`, label: `${i + 1}` }))}
              picked={`${schedule.day}`}
              disabled={off}
              onPick={(day) => onSave({ ...schedule, day: Number(day) })}
            />
          ) : schedule.kind === "every" ? (
            <>
              <PickRow
                title="How often"
                name="How often"
                options={everyOptions(schedule.minutes)}
                picked={`${schedule.minutes}`}
                disabled={off}
                onPick={(minutes) => onSave({ ...schedule, minutes: Number(minutes) })}
              />
              <PickRow
                title="Ends"
                name="Ends"
                options={[
                  { value: "never", label: "Never" },
                  { value: "date", label: "On a date" },
                ]}
                picked={schedule.until ? "date" : "never"}
                disabled={off}
                onPick={(ends) => onSave({ ...schedule, until: ends === "date" ? weekFrom(Date.now()) : undefined })}
              />
            </>
          ) : null}
          {schedule.kind === "weekly" || schedule.kind === "monthly" ? (
            <TimeRow
              title="Time"
              type="time"
              value={schedule.time}
              off={off}
              onSave={(time) => onSave({ ...schedule, time })}
            />
          ) : schedule.kind === "once" ? (
            <TimeRow
              title="Runs on"
              type="datetime-local"
              value={schedule.at}
              off={off}
              onSave={(at) => onSave({ ...schedule, at })}
            />
          ) : schedule.until ? (
            <TimeRow
              title="Until"
              type="datetime-local"
              value={schedule.until}
              off={off}
              onSave={(until) => onSave({ ...schedule, until })}
            />
          ) : null}
        </>
      ) : null}
    </Group>
  );
}

function TimeRow({
  title,
  type,
  value,
  off,
  onSave,
}: {
  title: string;
  type: "time" | "datetime-local";
  value: string;
  off: boolean;
  onSave: (value: string) => void;
}) {
  return (
    <label className="gr">
      <span className="rt">
        <b>{title}</b>
      </span>
      <input
        key={value}
        className="timein"
        type={type}
        defaultValue={value}
        disabled={off}
        required
        onBlur={(event) => {
          const next = event.target.value;
          if (next && next !== value) onSave(next);
        }}
        onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
      />
    </label>
  );
}

type WatchTrigger = Extract<Trigger, { kind: "gmail" | "phone.notification" }>;

const wordList = (text: string) =>
  text
    .split(",")
    .map((word) => word.trim())
    .filter(Boolean);

function Watch({ watch, onSave }: { watch: WatchTrigger; onSave: (watch: WatchTrigger) => Promise<boolean> }) {
  const [problem, setProblem] = useState<string | null>(null);
  const check = async (next: WatchTrigger) => {
    const wrong = watchProblem(next);
    setProblem(wrong);
    return !wrong && onSave(next);
  };
  return (
    <>
      {watch.kind === "gmail" ? (
        <WriteCard
          label={`From, in ${watch.account}`}
          text={watch.from ?? ""}
          oneLine
          empty="Any sender"
          onSave={(from) => check({ ...watch, from: from || undefined })}
        />
      ) : (
        <WriteCard label="App" text={watch.app} oneLine required onSave={(app) => check({ ...watch, app })} />
      )}
      <WriteCard
        label="Mentions any of"
        text={watch.words.join(", ")}
        oneLine
        empty="Anything"
        help="Put a comma between words. Any one of them is enough."
        onSave={(words) => check({ ...watch, words: wordList(words) })}
      />
      <Problem>{problem}</Problem>
    </>
  );
}

function Webhook({ routine }: { routine: Routine }) {
  const [provider, setProvider] = useState<WebhookProvider>(routine.webhook?.provider ?? "github");
  const [made, setMade] = useState<WebhookDetails | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (routine.webhook?.github || routine.webhook?.provisioning)
    return (
      <Group>
        <Row
          brand="github"
          title={routine.webhook.github?.repo ?? "GitHub"}
          sub={routine.webhook.github ? "Starts from this repository" : "Connecting to GitHub…"}
        />
      </Group>
    );
  const create = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const response = await fetch(`/api/routines/${encodeURIComponent(routine.id)}/webhook`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-chitti": "1" },
        body: JSON.stringify({ provider }),
      });
      if (!response.ok) throw new Error();
      setMade(WebhookDetails.parse(await response.json()));
    } catch {
      setProblem("Couldn't make the address. Try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Group
        label="Its address"
        help={
          made
            ? "Copy the secret now. It's shown once."
            : routine.webhook
              ? "A new address turns off the old one and its secret."
              : "Another app starts this routine by sending to its address."
        }
      >
        <PickRow
          title="Comes from"
          name="Where it comes from"
          options={[
            { value: "github", label: "GitHub" },
            { value: "generic", label: "Another app" },
          ]}
          picked={provider}
          onPick={(value) => setProvider(value as WebhookProvider)}
        />
        {made ? (
          <>
            <Row title="Address" sub={<code>{made.url}</code>} />
            <Row title="Secret" sub={<code>{made.secret}</code>} />
          </>
        ) : null}
        <ActRow
          title={made ? "Hide the secret" : routine.webhook ? "Make a new address" : "Make an address"}
          disabled={busy}
          onAct={made ? () => setMade(null) : create}
        />
      </Group>
      <Problem>{problem}</Problem>
    </>
  );
}

const SHOWN = 3;

async function loadRuns(routineId: string, before: string | null) {
  const query = before ? `?before=${encodeURIComponent(before)}` : "";
  const response = await fetch(`/api/routines/${encodeURIComponent(routineId)}/runs${query}`).catch(() => null);
  const page = response?.ok ? RoutineRuns.safeParse(await response.json()) : null;
  return page?.success ? page.data : null;
}

function LastRuns({ routine }: { routine: Routine }) {
  const now = useNow(60_000);
  const [runs, setRuns] = useState<RoutineRun[] | null>(null);
  const [before, setBefore] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const { state } = useChitti();
  const running = state.bots[routine.botId]?.turn?.id;
  useEffect(() => {
    void routine.lastRunAt;
    void running;
    let shown = true;
    void loadRuns(routine.id, null).then((page) => {
      if (!shown) return;
      setFailed(!page);
      if (!page) return;
      setRuns(page.runs);
      setBefore(page.before);
    });
    return () => {
      shown = false;
    };
  }, [routine.id, routine.lastRunAt, running]);
  const older = async () => {
    const page = await loadRuns(routine.id, before);
    setFailed(!page);
    if (!page) return;
    setRuns((have) => [...(have ?? []), ...page.runs]);
    setBefore(page.before);
  };
  return (
    <Group
      label="Last runs"
      aside={
        !all && runs && runs.length > SHOWN ? (
          <button type="button" className="textbtn" onClick={() => setAll(true)}>
            Show all
          </button>
        ) : null
      }
      help={failed ? "Couldn't load its runs." : undefined}
    >
      {runs?.length ? (
        runs.slice(0, all ? undefined : SHOWN).map((run) => {
          const { text, failed: bad } = runResult(run);
          const steps = run.steps.slice(0, -1);
          return (
            <ActRow
              key={run.id}
              title={dayAndTime(run.startedAt, now)}
              sub={
                <>
                  {open === run.id
                    ? steps.map(({ at, summary }) => <span key={`${at}${summary}`}>{summary}</span>)
                    : null}
                  {bad ? null : <span className={open === run.id ? undefined : "clamp"}>{text}</span>}
                </>
              }
              bad={bad ? text : undefined}
              onAct={() => setOpen(open === run.id ? null : run.id)}
            />
          );
        })
      ) : (
        <p className="none">{runs ? "It hasn't run yet." : failed ? "" : "Loading…"}</p>
      )}
      {all && before ? <ActRow title="Show older" onAct={older} /> : null}
    </Group>
  );
}
