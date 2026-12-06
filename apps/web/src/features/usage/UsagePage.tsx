import type { TimingSummary } from "@chitti/core/timings.logic";
import { useEffect, useState } from "react";
import { useChitti, useNow } from "../../lib/store";
import { compactTokens, heatLevels, range, resetLabel } from "./usage.logic";
import { WaitTimings } from "./WaitTimings";

type Window = { id: string; label: string; usedPercent: number; resetsAt: number | null; pace: number | null };
type View = {
  codex: {
    windows: Window[];
    blocked: boolean;
    share: { mine: number; friend: number; unknown: number; parts: { who: string; pct: number }[] } | null;
  };
  claude: { windows: Window[]; blocked: boolean };
  tokensToday: number;
  heat: number[];
  heatStart: number;
  timings?: TimingSummary[];
};

const FRIEND = "color-mix(in oklch, var(--ink3) 45%, transparent)";

function useUsage() {
  const [view, setView] = useState<View | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch("/api/usage")
        .then((r) => r.json())
        .then((v: View) => alive && setView(v))
        .catch(() => {});
    load();
    const t = setInterval(load, 60_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);
  return view;
}

function Track({ name, w, now }: { name: string; w: Window; now: number }) {
  return (
    <div className="goal">
      <div className="top">
        {name} · {w.label}
        <span>
          {Math.round(w.usedPercent)}%{w.resetsAt ? ` · resets ${resetLabel(w.resetsAt, now)}` : ""}
        </span>
      </div>
      <div
        className="track"
        style={{
          ["--p" as string]: `${Math.min(100, w.usedPercent)}%`,
          ["--pace" as string]: `${Math.round((w.pace ?? 0) * 100)}%`,
        }}
      >
        <i />
        {w.pace !== null ? <b /> : null}
      </div>
    </div>
  );
}

export function UsagePage({ phone }: { phone: boolean }) {
  const view = useUsage();
  const { state } = useChitti();
  const now = useNow();
  const colorOf = (who: string) => (state.bots[who] ? `var(--${state.bots[who]!.bot.color})` : "var(--ink2)");
  const main = view?.codex.windows[0];
  const share = view?.codex.share;
  const used = main?.usedPercent ?? 0;
  const parts = share?.parts ?? [];
  const known = parts.reduce((a, p) => a + p.pct, 0) + (share?.unknown ?? 0) + (share?.friend ?? 0);
  const before = Math.max(0, used - known);
  const levels = heatLevels(view?.heat ?? []);
  const firstDay = view ? new Date(view.heatStart).getDay() : 0;
  const pad = (firstDay + 6) % 7;

  return (
    <div className="page">
      <div className="ph1">
        <h2 hidden={phone}>Usage</h2>
        <p>Codex runs on your friend's plan, so your part is an estimate. Your T3 threads count too.</p>
      </div>
      <div className="figs">
        <div className="fig">
          <b>{share ? range(share.mine, share.mine + share.unknown) : "–"}</b>
          <span>yours, this {main?.label === "weekly" ? "week" : `${main?.label ?? ""} window`.trim()}</span>
        </div>
        <div className="fig">
          <b>{main ? `${Math.round(used)}%` : "–"}</b>
          <span>{main ? `plan used, resets ${resetLabel(main.resetsAt, now)}` : "plan used"}</span>
        </div>
        <div className="fig">
          <b>{view ? compactTokens(view.tokensToday) : "–"}</b>
          <span>your tokens today</span>
        </div>
      </div>
      {main ? (
        <div className="sec">
          <div className="split" role="img" aria-label="Who used the plan this window">
            {parts.map((p) => (
              <i key={p.who} style={{ ["--f" as string]: p.pct, ["--c" as string]: colorOf(p.who) }} />
            ))}
            {share?.unknown ? <i className="hatch" style={{ ["--f" as string]: share.unknown }} /> : null}
            {(share?.friend ?? 0) + before > 0 ? (
              <i style={{ ["--f" as string]: (share?.friend ?? 0) + before, ["--c" as string]: FRIEND }} />
            ) : null}
            <i className="rest" style={{ ["--f" as string]: Math.max(0, 100 - used) }} />
          </div>
          <div className="legend">
            {parts.map((p) => (
              <span key={p.who}>
                <i className="dot" style={{ ["--c" as string]: colorOf(p.who) }} />
                {p.who} {Math.round(p.pct)}%
              </span>
            ))}
            {share?.unknown ? (
              <span>
                <i className="hatch" />
                can't tell {Math.round(share.unknown)}%
              </span>
            ) : null}
            <span>
              <i className="dot" style={{ ["--c" as string]: FRIEND }} />
              {before > 0 ? "friend, or before Chitti was watching" : "friend"}{" "}
              {Math.round((share?.friend ?? 0) + before)}%
            </span>
          </div>
        </div>
      ) : null}
      <div className="sec">
        <h3>
          Limits<span>the line is an even pace to the reset</span>
        </h3>
        {view?.codex.windows.map((w) => (
          <Track key={`codex-${w.id}`} name="Codex" w={w} now={now} />
        ))}
        {view?.claude.windows.map((w) => (
          <Track key={`claude-${w.id}`} name="Claude" w={w} now={now} />
        ))}
        {view && !view.codex.windows.length && !view.claude.windows.length ? (
          <p className="meta">No limits reported yet; they appear after the first turn.</p>
        ) : null}
      </div>
      {view ? <WaitTimings summaries={view.timings ?? []} /> : null}
      <div className="sec">
        <h3>Your last 12 weeks</h3>
        <div className="heatwrap">
          <div className="days">
            <span>M</span>
            <span />
            <span>W</span>
            <span />
            <span>F</span>
            <span />
            <span>S</span>
          </div>
          <div className="heat" role="img" aria-label="Tokens per day, last 12 weeks">
            {Array.from({ length: pad }, (_, i) => (
              <i key={`pad-${i}`} className="z" style={{ visibility: "hidden" }} />
            ))}
            {levels.map((a, i) => (
              <i
                key={i}
                className={a ? "" : "z"}
                style={a ? { ["--a" as string]: `${a}%` } : undefined}
                title={`${compactTokens(view?.heat[i] ?? 0)} tokens`}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
