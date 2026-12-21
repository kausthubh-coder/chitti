import type { Routine, Schedule, Trigger } from "@chitti/core/protocol";
import { describeTrigger } from "@chitti/core/schedule.logic";
import { isWatch, watchProblem, watchStopReason } from "@chitti/core/signals.logic";
import { Bell, CirclePlay, Mail, Pause, Pencil, Play, Plus, Zap } from "lucide-react";
import { type FormEvent, useState } from "react";
import { navigate } from "../../lib/router";
import { client, useChitti } from "../../lib/store";
import { Bubble } from "../../ui/bubbles";

const PRESETS: { label: string; days: number[] }[] = [
  { label: "Every day", days: [0, 1, 2, 3, 4, 5, 6] },
  { label: "Weekdays", days: [1, 2, 3, 4, 5] },
  { label: "Weekends", days: [0, 6] },
  { label: "Monthly", days: [] },
];

function AddRoutine({ botId, onDone }: { botId: string; onDone: () => void }) {
  const [title, setTitle] = useState("");
  const [prompt, setPrompt] = useState("");
  const [preset, setPreset] = useState(0);
  const [time, setTime] = useState("07:00");
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const p = PRESETS[preset]!;
    const schedule: Schedule = p.days.length
      ? { kind: "weekly", time, days: p.days }
      : { kind: "monthly", time, day: 1 };
    const receipt = await client.send({
      type: "routine.add",
      botId,
      title: title.trim(),
      prompt: (prompt || title).trim(),
      schedule,
    });
    if (receipt.ok) onDone();
    else setError(receipt.error);
  };
  return (
    <form className="routineform" onSubmit={submit}>
      <input
        className="in"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="Morning cleanup"
        aria-label="Routine name"
        required
      />
      <textarea
        className="in ta"
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        placeholder="What to do each time"
        rows={2}
        aria-label="What to do"
      />
      <div className="when">
        <select
          className="in"
          value={preset}
          onChange={(e) => setPreset(Number(e.target.value))}
          aria-label="How often"
        >
          {PRESETS.map((p, i) => (
            <option key={p.label} value={i}>
              {p.label}
            </option>
          ))}
        </select>
        <input
          className="in"
          type="time"
          value={time}
          onChange={(e) => setTime(e.target.value)}
          aria-label="Time"
          required
        />
      </div>
      {error ? <p className="err">{error}</p> : null}
      <div className="acts">
        <Bubble type="submit" className="btn pri" disabled={!title.trim()}>
          Add routine
        </Bubble>
        <button type="button" className="btn ghost" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}

const TriggerIcon = ({ trigger }: { trigger: Trigger }) =>
  trigger.kind === "gmail" ? (
    <Mail className="i s" />
  ) : trigger.kind === "phone.notification" ? (
    <Bell className="i s" />
  ) : (
    <Zap className="i s" />
  );

const wordList = (text: string) =>
  text
    .split(",")
    .map((w) => w.trim())
    .filter(Boolean);

function EditRoutine({ routine, onDone }: { routine: Routine; onDone: () => void }) {
  const watch = isWatch(routine.schedule) ? routine.schedule : null;
  const [title, setTitle] = useState(routine.title);
  const [prompt, setPrompt] = useState(routine.prompt);
  const [source, setSource] = useState(
    watch?.kind === "gmail" ? (watch.from ?? "") : watch?.kind === "phone.notification" ? watch.app : "",
  );
  const [words, setWords] = useState(watch?.words.join(", ") ?? "");
  const [error, setError] = useState<string | null>(null);
  const schedule: Trigger | null = !watch
    ? null
    : watch.kind === "gmail"
      ? { ...watch, from: source.trim() || undefined, words: wordList(words) }
      : { ...watch, app: source.trim(), words: wordList(words) };
  const problem = schedule && isWatch(schedule) ? watchProblem(schedule) : null;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (problem) return;
    const receipt = await client.send({
      type: "routine.update",
      routineId: routine.id,
      patch: { title: title.trim(), prompt: prompt.trim(), ...(schedule ? { schedule } : {}) },
    });
    if (receipt.ok) onDone();
    else setError(receipt.error);
  };
  const remove = async () => {
    const receipt = await client.send({ type: "routine.remove", routineId: routine.id });
    if (receipt.ok) onDone();
    else setError(receipt.error);
  };
  return (
    <form className="routineform" onSubmit={submit}>
      <input
        className="in"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        aria-label="Routine name"
        maxLength={80}
        required
      />
      <textarea
        className="in ta"
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        rows={2}
        aria-label="What to do"
        maxLength={2000}
        required
      />
      {watch ? (
        <div className="watch">
          <label>
            <span>{watch.kind === "gmail" ? `From, in ${watch.account}` : "App"}</span>
            <input
              className="in"
              value={source}
              onChange={(e) => setSource(e.target.value)}
              placeholder={watch.kind === "gmail" ? "Any sender" : "Uber"}
              required={watch.kind === "phone.notification"}
            />
          </label>
          <label>
            <span>Mentions any of</span>
            <input
              className="in"
              value={words}
              onChange={(e) => setWords(e.target.value)}
              placeholder="WebAssign, Gradescope"
              aria-describedby={`${routine.id}-words`}
              aria-invalid={problem ? true : undefined}
            />
          </label>
        </div>
      ) : null}
      {schedule ? (
        <p className="meta" id={`${routine.id}-words`}>
          Separate words with commas; any one of them matches.
          <br />
          {describeTrigger(schedule)}
        </p>
      ) : null}
      {problem ? (
        <p className="err" role="alert">
          {problem}
        </p>
      ) : null}
      {error ? (
        <p className="err" role="alert">
          {error}
        </p>
      ) : null}
      <div className="acts">
        <Bubble type="submit" className="btn pri" disabled={!title.trim() || !prompt.trim() || Boolean(problem)}>
          Save
        </Bubble>
        <button type="button" className="btn ghost" onClick={remove}>
          Delete
        </button>
        <button type="button" className="btn ghost" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}

export function Routines({ botId }: { botId: string }) {
  const { state } = useChitti();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const mine = Object.values(state.routines).filter((r) => r.botId === botId);
  return (
    <section className="sec bot-routines" aria-label="Routines">
      <h3>
        Routines
        <button type="button" className="btn ico" aria-label="Add routine" onClick={() => setAdding(true)}>
          <Plus className="i s" />
        </button>
      </h3>
      {mine.length ? (
        <div className="panel">
          {mine.map((r) => {
            const why = watchStopReason(state, state.bots[botId]?.bot.apps ?? [], r.schedule);
            return editing === r.id ? (
              <EditRoutine key={r.id} routine={r} onDone={() => setEditing(null)} />
            ) : (
              <div key={r.id} className={r.enabled ? "lrow routine" : "lrow routine off"}>
                <TriggerIcon trigger={r.schedule} />
                <div className="grow">
                  <button type="button" className="what" onClick={() => setEditing(r.id)}>
                    {r.title}
                    <span>
                      {r.enabled ? "" : "Paused · "}
                      {describeTrigger(r.schedule)}
                    </span>
                  </button>
                  {r.enabled && why ? (
                    <button type="button" className="why" onClick={() => navigate({ name: "connections" })}>
                      {why.text}
                    </button>
                  ) : null}
                </div>
                {r.schedule.kind === "webhook" || isWatch(r.schedule) ? null : (
                  <button
                    type="button"
                    className="btn ico"
                    aria-label={`Run ${r.title} now`}
                    title="Run now"
                    onClick={() => client.send({ type: "routine.run", routineId: r.id })}
                  >
                    <Play className="i s" />
                  </button>
                )}
                <button
                  type="button"
                  className="btn ico"
                  aria-label={r.enabled ? `Pause ${r.title}` : `Resume ${r.title}`}
                  title={r.enabled ? "Pause" : "Resume"}
                  onClick={() =>
                    client.send({ type: "routine.update", routineId: r.id, patch: { enabled: !r.enabled } })
                  }
                >
                  {r.enabled ? <Pause className="i s" /> : <CirclePlay className="i s" />}
                </button>
                <button
                  type="button"
                  className="btn ico"
                  aria-label={`Edit ${r.title}`}
                  title="Edit"
                  onClick={() => setEditing(r.id)}
                >
                  <Pencil className="i s" />
                </button>
              </div>
            );
          })}
        </div>
      ) : null}
      {!mine.length && !adding ? (
        <p className="meta">None yet. Ask in chat ("every morning at 7…") or add one.</p>
      ) : null}
      {adding ? <AddRoutine botId={botId} onDone={() => setAdding(false)} /> : null}
    </section>
  );
}
