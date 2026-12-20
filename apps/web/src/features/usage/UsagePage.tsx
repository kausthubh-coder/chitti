import { botName } from "@chitti/core/bots.logic";
import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { navigate } from "../../lib/router";
import "./optimize.css";
import type { TimingSummary } from "@chitti/core/timings.logic";
import { usageWindowPace } from "@chitti/core/usage.logic";
import { useChitti, useNow } from "../../lib/store";
import { useRestView } from "../../lib/useRestView";
import { compactTokens, heatLevels, type PlanWindow, range, resetLabel, weeklyPace } from "./usage.logic";
import { WaitTimings } from "./WaitTimings";

type View = {
  codex: {
    windows: PlanWindow[];
    blocked: boolean;
    share: { mine: number; friend: number; unknown: number; parts: { who: string; pct: number }[] } | null;
  };
  claude: { windows: PlanWindow[]; blocked: boolean };
  tokensToday: number;
  heat: number[];
  heatStart: number;
  timings?: TimingSummary[];
};

const FRIEND = "color-mix(in oklch, var(--ink3) 45%, transparent)";

const useUsage = () => useRestView<View>("usage", "/api/usage").data;

function Track({ name, w, now }: { name: string; w: PlanWindow; now: number }) {
  const pace = usageWindowPace(w.resetsAt, w.label, now);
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
          ["--pace" as string]: `${Math.round((pace ?? 0) * 100)}%`,
        }}
      >
        <i />
        {pace !== null ? <b /> : null}
      </div>
    </div>
  );
}

function Optimize({ view, now }: { view: View; now: number }) {
  const { state } = useChitti();
  const [open, setOpen] = useState(false);
  const codex = weeklyPace(view.codex.windows, now);
  const claude = weeklyPace(view.claude.windows, now);
  const highlight = !codex || (claude && claude.excess > codex.excess) ? claude : codex;
  if (!highlight) return null;
  const main = highlight === codex && highlight.window.id === view.codex.windows[0]?.id;
  const contributor = main
    ? view.codex.share?.parts.find((p) => p.pct >= 1 && Object.hasOwn(state.bots, p.who))
    : undefined;
  const bot = contributor ? state.bots[contributor.who]?.bot : null;
  const routines = Object.values(state.routines).filter((r) => r.enabled);
  const { window, elapsed } = highlight;
  return (
    <section className="sec optimize" aria-label="Weekly usage">
      <div className="optimize-head">
        <div>
          <b>
            {highlight === codex ? "Codex" : "Claude"} · {window.label}
          </b>
          <p className="meta">
            {Math.round(window.usedPercent)}% used with {elapsed}% of the week gone. Resets{" "}
            {resetLabel(window.resetsAt, now)}.
          </p>
        </div>
        <button
          type="button"
          className="btn ghost"
          aria-expanded={open}
          aria-controls="usage-suggestions"
          onClick={() => setOpen(!open)}
        >
          Optimize usage <ChevronDown className="i s" aria-hidden />
        </button>
      </div>
      <div id="usage-suggestions" hidden={!open}>
        {bot && contributor ? (
          <p>
            Chitti estimates {botName(bot)} used {Math.round(contributor.pct)}% of the plan this week. For routine work,
            open the bot’s details and check reasoning effort under Models.
          </p>
        ) : (
          <p>
            For routine work, open a bot’s details and check reasoning effort under Models. Save higher effort for
            harder tasks.
          </p>
        )}
        {routines.length ? (
          <p>
            Review the schedule for{" "}
            {routines.length === 1 ? "your active routine" : `your ${routines.length} active routines`}. Pause any you
            no longer need.
          </p>
        ) : (
          <p>Group related requests in one message and save nonurgent work for after the reset.</p>
        )}
        {routines.length || bot ? (
          <div className="optimize-actions">
            {bot ? (
              <button type="button" className="btn ghost" onClick={() => navigate({ name: "bot", botId: bot.id })}>
                Open {botName(bot)}
              </button>
            ) : null}
            {routines.length ? (
              <button type="button" className="btn ghost" onClick={() => navigate({ name: "routines" })}>
                Review routines
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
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
      {view ? <Optimize view={view} now={now} /> : null}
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
