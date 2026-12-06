import { type TimingSummary, timingDuration, timingGroups, timingRows } from "@chitti/core/timings.logic";
import { SegmentedControl } from "bubli";
import { useState } from "react";
import { waitSections } from "./usage.logic";

const PERIODS = [
  { key: "1", label: "24 h" },
  { key: "7", label: "7 days" },
];

export function WaitTimings({ summaries }: { summaries: TimingSummary[] }) {
  const [days, setDays] = useState<TimingSummary["days"]>(1);
  const [selected, setSelected] = useState("");
  const groups = timingGroups(summaries);
  const group = groups.find((g) => g.key === selected) ?? groups[0];
  const sections = group ? waitSections(timingRows(group.summaries, days)) : [];
  return (
    <section className="sec wait-timings" aria-labelledby="wait-timings">
      <h3 id="wait-timings">
        Wait times<span>median, then the slowest 1 in 10 (p90)</span>
      </h3>
      {group ? (
        <>
          <div className="wait-filters">
            {groups.length > 1 ? (
              <fieldset className="scopes" aria-label="Device and route">
                {groups.map(({ key, label }) => (
                  <button
                    key={key}
                    type="button"
                    className={key === group.key ? "scope on" : "scope"}
                    aria-pressed={key === group.key}
                    onClick={() => setSelected(key)}
                  >
                    {label}
                  </button>
                ))}
              </fieldset>
            ) : (
              <span className="wait-route">{group.label}</span>
            )}
            <SegmentedControl
              aria-label="Time range"
              value={String(days)}
              items={PERIODS}
              onValueChange={(value) => setDays(value === "7" ? 7 : 1)}
            />
          </div>
          <div className="wait-list">
            {sections.map(({ total, parts }) => (
              <section key={total.span} className="wait-item" aria-label={total.label}>
                <div className="wait-head">
                  <b>{total.label}</b>
                  {total.stats ? (
                    <span className="wait-value">
                      <b>{timingDuration(total.stats.median)}</b>
                      <span>
                        p90 {timingDuration(total.stats.p90)} · {total.stats.count}×
                      </span>
                    </span>
                  ) : (
                    <span className="wait-none">not measured yet</span>
                  )}
                </div>
                {parts.length ? (
                  <ul className="wait-parts">
                    {parts.map(({ span, label, stats, share }) => (
                      <li key={span}>
                        <span className="wait-part-top">
                          <span>{label}</span>
                          <span className="tnum">
                            {timingDuration(stats?.median)}
                            <i>{stats ? ` · p90 ${timingDuration(stats.p90)}` : ""}</i>
                          </span>
                        </span>
                        <span className="wait-bar" aria-hidden="true">
                          <i style={{ ["--p" as string]: `${share}%` }} />
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </section>
            ))}
          </div>
        </>
      ) : (
        <p className="meta">Wait times appear as you use Chitti.</p>
      )}
    </section>
  );
}
