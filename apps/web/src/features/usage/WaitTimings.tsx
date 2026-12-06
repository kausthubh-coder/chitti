import { type TimingSummary, timingDuration, timingGroups, timingRows } from "@chitti/core/timings.logic";
import { useState } from "react";

export function WaitTimings({ summaries }: { summaries: TimingSummary[] }) {
  const [days, setDays] = useState<TimingSummary["days"]>(1);
  const [selected, setSelected] = useState("");
  const groups = timingGroups(summaries);
  const group = groups.find((g) => g.key === selected) ?? groups[0];
  return (
    <section className="sec wait-timings" aria-labelledby="wait-timings">
      <h3 id="wait-timings">Wait times</h3>
      {group ? (
        <>
          <div className="wait-filters">
            <fieldset className="scopes" aria-label="Time range">
              {([1, 7] as const).map((period) => (
                <button
                  key={period}
                  type="button"
                  className={period === days ? "scope on" : "scope"}
                  aria-pressed={period === days}
                  onClick={() => setDays(period)}
                >
                  {period === 1 ? "Last 24 h" : "Last 7 days"}
                </button>
              ))}
            </fieldset>
            <select
              className="scope"
              aria-label="Client and route"
              value={group.key}
              onChange={(event) => setSelected(event.target.value)}
            >
              {groups.map(({ key, label }) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <table className="wait-table" aria-label={`Wait times for ${group.label}`}>
            <thead>
              <tr>
                <th scope="col">Action</th>
                <th scope="col">Median</th>
                <th scope="col">P90</th>
                <th scope="col">Count</th>
              </tr>
            </thead>
            <tbody>
              {timingRows(group.summaries, days).map(({ span, label, detail, stats }) => (
                <tr key={span} className={detail ? "wait-part" : "wait-total"}>
                  <th scope="row">{label}</th>
                  <td>{timingDuration(stats?.median)}</td>
                  <td>{timingDuration(stats?.p90)}</td>
                  <td>{stats?.count ?? 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : (
        <p className="meta">Wait times appear as you use Chitti.</p>
      )}
    </section>
  );
}
