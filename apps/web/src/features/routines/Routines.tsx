import type { Schedule } from "@chitti/core/protocol";
import { describeSchedule } from "@chitti/core/schedule.logic";
import { Play, Plus, Trash2, Zap } from "lucide-react";
import { type FormEvent, useState } from "react";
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

export function Routines({ botId }: { botId: string }) {
  const { state } = useChitti();
  const [adding, setAdding] = useState(false);
  const mine = Object.values(state.routines).filter((r) => r.botId === botId);
  return (
    <div>
      <h4>
        Routines
        <button type="button" className="btn ico" aria-label="Add routine" onClick={() => setAdding(true)}>
          <Plus className="i s" />
        </button>
      </h4>
      {mine.map((r) => (
        <div key={r.id} className="lrow routine">
          <Zap className="i s" />
          <span className="grow">
            {r.title}
            <span>{describeSchedule(r.schedule)}</span>
          </span>
          <button
            type="button"
            className="btn ico"
            aria-label={`Run ${r.title} now`}
            title="Run now"
            onClick={() => client.send({ type: "routine.run", routineId: r.id })}
          >
            <Play className="i s" />
          </button>
          <button
            type="button"
            className="btn ico"
            aria-label={`Delete ${r.title}`}
            title="Delete"
            onClick={() => client.send({ type: "routine.remove", routineId: r.id })}
          >
            <Trash2 className="i s" />
          </button>
        </div>
      ))}
      {!mine.length && !adding ? (
        <p className="meta">None yet. Ask in chat ("every morning at 7…") or add one.</p>
      ) : null}
      {adding ? <AddRoutine botId={botId} onDone={() => setAdding(false)} /> : null}
    </div>
  );
}
