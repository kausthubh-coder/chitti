import type { Routine, RoutineRun, Schedule, Trigger, WebhookProvider } from "@chitti/core/protocol";
import { RoutineRuns, WebhookDetails } from "@chitti/core/protocol";
import {
  dayAndTime,
  dayOptions,
  everyOptions,
  hasEnded,
  nextLine,
  runResult,
  scheduleOf,
  toggleDay,
  weekFrom,
} from "@chitti/core/routineView.logic";
import { describeTrigger, fromLocalTime } from "@chitti/core/schedule.logic";
import { isWatch, watchProblem, watchStopReason } from "@chitti/core/signals.logic";
import { Bell, Calendar, type LucideIcon, Mail, Pause, Play, Zap } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { feel } from "../../lib/haptics";
import { fetchChitti, useChitti, useNow } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { useSave } from "../../lib/useSave";
import { Alert } from "../../ui/Alert";
import { T } from "../../ui/kit";
import { ActRow, Big, Group, Line, Note, PickRow, Problem, QuietButton, Row, TextButton } from "../../ui/rows";
import { WriteCard } from "../../ui/WriteCard";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const two = (n: number) => `${n}`.padStart(2, "0");
const HOURS = Array.from({ length: 24 }, (_, hour) => ({
  value: two(hour),
  label: `${hour % 12 || 12} ${hour < 12 ? "AM" : "PM"}`,
}));
const minutesFor = (minute: string) =>
  [...new Set([...Array.from({ length: 12 }, (_, i) => two(i * 5)), minute])]
    .sort()
    .map((value) => ({ value, label: `:${value}` }));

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
            sub={stopped || routine.enabled ? undefined : "Paused"}
            bad={stopped?.text}
          />
        </Group>
      )}
      {isWatch(routine.schedule) ? (
        <Watch watch={routine.schedule} onSave={(schedule) => update({ schedule })} />
      ) : null}
      {routine.schedule.kind === "webhook" ? <Webhook routine={routine} /> : null}
      {deleting ? null : <Problem>{problem}</Problem>}
      <LastRuns routine={routine} />
      <View style={{ flexDirection: "row", gap: 10 }}>
        {ended ? null : (
          <View style={{ flex: 1 }}>
            <Big
              look="quiet"
              icon={routine.enabled ? Pause : Play}
              title={routine.enabled ? "Pause" : "Turn on"}
              disabled={off}
              onPress={() => update({ enabled: !routine.enabled })}
            />
          </View>
        )}
        {timed ? (
          <View style={{ flex: 1 }}>
            <Big title="Run now" disabled={off} onPress={() => save({ type: "routine.run", routineId: routine.id })} />
          </View>
        ) : null}
      </View>
      <QuietButton title="Delete routine" danger onPress={() => setDeleting(true)} />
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
  const { c } = useTheme();
  const now = useNow(60_000);
  const [open, setOpen] = useState(false);
  return (
    <Group label="When" help={open ? "Changes save as you make them." : undefined}>
      <ActRow
        icon={Calendar}
        title={describeTrigger(schedule)}
        sub={nextLine(routine, now)}
        expanded={open}
        onAct={() => setOpen(!open)}
      />
      {open ? (
        <>
          {schedule.kind === "weekly" ? (
            <View style={{ flexDirection: "row", justifyContent: "space-between", padding: 14 }}>
              <Line />
              {DAYS.map((name, day) => {
                const on = schedule.days.includes(day);
                return (
                  <Pressable
                    key={name}
                    disabled={off}
                    onPress={() => {
                      feel.toggle();
                      onSave(toggleDay(schedule, day));
                    }}
                    accessibilityRole="checkbox"
                    accessibilityLabel={name}
                    accessibilityState={{ checked: on, disabled: off }}
                    hitSlop={{ top: 4, bottom: 4, left: 2, right: 2 }}
                    style={{
                      width: 40,
                      height: 40,
                      borderRadius: 13,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: on ? c.me : c.bubble,
                    }}
                  >
                    <T v="label" color={on ? c.onMe : c.ink2} style={{ fontSize: 15 }}>
                      {name[0]!}
                    </T>
                  </Pressable>
                );
              })}
            </View>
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
            <TimeRows time={schedule.time} off={off} onSave={(time) => onSave({ ...schedule, time })} />
          ) : schedule.kind === "once" ? (
            <DayRows key={schedule.at} at={schedule.at} off={off} onSave={(at) => onSave({ ...schedule, at })} />
          ) : schedule.until ? (
            <DayRows
              key={schedule.until}
              at={schedule.until}
              off={off}
              onSave={(until) => onSave({ ...schedule, until })}
            />
          ) : null}
        </>
      ) : null}
    </Group>
  );
}

function TimeRows({ time, off, onSave }: { time: string; off: boolean; onSave: (time: string) => void }) {
  const [hour = "08", minute = "00"] = time.split(":");
  return (
    <>
      <PickRow
        title="Hour"
        name="Hour"
        options={HOURS}
        picked={hour}
        disabled={off}
        onPick={(value) => onSave(`${value}:${minute}`)}
      />
      <PickRow
        title="Minutes"
        name="Minutes"
        options={minutesFor(minute)}
        picked={minute}
        disabled={off}
        onPick={(value) => onSave(`${hour}:${value}`)}
      />
    </>
  );
}

function DayRows({ at, off, onSave }: { at: string; off: boolean; onSave: (at: string) => void }) {
  const [draft, setDraft] = useState(at);
  const [day = "", time = ""] = draft.split("T");
  const pick = (next: string) => {
    setDraft(next);
    if (fromLocalTime(next) > Date.now()) onSave(next);
  };
  return (
    <>
      <PickRow
        title="Day"
        name="Day"
        options={dayOptions(Date.now(), day)}
        picked={day}
        disabled={off}
        onPick={(value) => pick(`${value}T${time}`)}
      />
      <TimeRows time={time} off={off} onSave={(value) => pick(`${day}T${value}`)} />
      {draft !== at && fromLocalTime(draft) <= Date.now() ? (
        <Row title="That time has passed" sub="Pick a later one to save it." />
      ) : null}
    </>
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

function Copyable({ children }: { children: string }) {
  const { c } = useTheme();
  return (
    <Text selectable style={{ color: c.ink2, fontFamily: "monospace", fontSize: 13, lineHeight: 19 }}>
      {children}
    </Text>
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
      const response = await fetchChitti(`/api/routines/${encodeURIComponent(routine.id)}/webhook`, {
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
            <Row title="Address" sub={<Copyable>{made.url}</Copyable>} />
            <Row title="Secret" sub={<Copyable>{made.secret}</Copyable>} />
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
  try {
    const response = await fetchChitti(`/api/routines/${encodeURIComponent(routineId)}/runs${query}`);
    return response.ok ? (RoutineRuns.safeParse(await response.json()).data ?? null) : null;
  } catch {
    return null;
  }
}

function LastRuns({ routine }: { routine: Routine }) {
  const { c } = useTheme();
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
      aside={!all && runs && runs.length > SHOWN ? <TextButton title="Show all" onPress={() => setAll(true)} /> : null}
      help={failed ? "Couldn't load its runs." : undefined}
    >
      {runs?.length ? (
        runs.slice(0, all ? undefined : SHOWN).map((run) => {
          const { text, failed: bad } = runResult(run);
          const unfolded = open === run.id;
          return (
            <ActRow
              key={run.id}
              title={dayAndTime(run.startedAt, now)}
              sub={
                <>
                  {unfolded
                    ? run.steps.slice(0, -1).map(({ at, summary }) => (
                        <T key={`${at}${summary}`} v="meta" color={c.ink3}>
                          {summary}
                        </T>
                      ))
                    : null}
                  {bad ? null : (
                    <T v="meta" color={c.ink3} lines={unfolded ? undefined : 2}>
                      {text}
                    </T>
                  )}
                </>
              }
              bad={bad ? text : undefined}
              expanded={unfolded}
              onAct={() => setOpen(unfolded ? null : run.id)}
            />
          );
        })
      ) : (
        <Note>{runs ? "It hasn't run yet." : failed ? "Open this page again to try." : "Loading…"}</Note>
      )}
      {all && before ? <ActRow title="Show older" onAct={older} /> : null}
    </Group>
  );
}
