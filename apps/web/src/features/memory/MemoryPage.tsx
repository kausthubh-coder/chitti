import { botName, nameOf } from "@chitti/core/bots.logic";
import { importPreview, latestImportDraft, untilLabel } from "@chitti/core/memory.logic";
import { type Fact, TEAM } from "@chitti/core/protocol";
import { Menu } from "bubli";
import { Check, Download, MoreHorizontal, Pencil, Pin, Plus, Trash2, X } from "lucide-react";
import { type FormEvent, useEffect, useId, useState } from "react";
import "./workLog.css";
import { navigate } from "../../lib/router";
import { client, useChitti, useNow } from "../../lib/store";

const WEEK = 7 * 86_400_000;

function dateLabel(at: number, now: number) {
  if (now - at < 86_400_000 && new Date(at).toDateString() === new Date(now).toDateString()) return "today";
  return new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function ReportSource({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  const [reply, setReply] = useState<string | null>(null);
  const area = useId();
  useEffect(() => {
    if (!open) return;
    const request = new AbortController();
    fetch(`/api/memory/source?id=${encodeURIComponent(id)}`, { signal: request.signal, cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const data = (await response.json()) as { text: string };
        if (!request.signal.aborted) setReply(data.text);
      })
      .catch(() => {
        if (!request.signal.aborted) setReply("");
      });
    return () => request.abort();
  }, [open, id]);
  return (
    <div className="work-source">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={area}
        onClick={() => {
          setReply(null);
          setOpen(!open);
        }}
      >
        {open ? "Hide original reply" : "View original reply"}
      </button>
      <div id={area} hidden={!open} aria-live="polite">
        {open ? (
          reply ? (
            <blockquote>{reply}</blockquote>
          ) : (
            <p>{reply === null ? "Loading reply…" : "The original reply is unavailable."}</p>
          )
        ) : null}
      </div>
    </div>
  );
}

function FactRow({ fact, color, now, scopes }: { fact: Fact; color: string; now: number; scopes: string[] }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(fact.text);
  const [scope, setScope] = useState(fact.scope);
  const [error, setError] = useState<string | null>(null);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    const receipt = await client.send({ type: "fact.update", factId: fact.id, patch: { text: text.trim(), scope } });
    if (!receipt.ok) {
      setError(receipt.error);
      return;
    }
    setError(null);
    setEditing(false);
  };
  return (
    <div className={`fact${fact.pinned ? " pinned" : ""}`}>
      <i className="dot" style={{ ["--c" as string]: color }} />
      {editing ? (
        <form onSubmit={save} className="factedit">
          <input
            className="in"
            maxLength={500}
            value={text}
            onChange={(e) => setText(e.target.value)}
            aria-label="Edit fact"
          />
          <select className="in" aria-label="Move fact to" value={scope} onChange={(e) => setScope(e.target.value)}>
            {scopes.map((id) => (
              <option key={id} value={id}>
                Belongs to {id === TEAM ? "Everyone" : id}
              </option>
            ))}
          </select>
          {fact.workLog && (scope !== fact.scope || text.trim() !== fact.text) ? (
            <p className="work-edit-note">
              {scope === TEAM && fact.scope !== TEAM ? "All bots will be able to read this report. " : ""}Saving removes
              the link to the original reply.
            </p>
          ) : null}
          {error ? (
            <p className="err" role="alert">
              {error}
            </p>
          ) : null}
          <button type="submit" className="btn ico" aria-label="Save">
            <Check className="i s" />
          </button>
          <button type="button" className="btn ico" aria-label="Cancel" onClick={() => setEditing(false)}>
            <X className="i s" />
          </button>
        </form>
      ) : (
        <div>
          {fact.text}
          {now - fact.at < WEEK ? <em>New</em> : null}
        </div>
      )}
      <div className="src">
        {fact.workLog ? (
          <>
            {new Date(fact.workLog.at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}{" "}
            · {fact.workLog.itemId ? "From chat" : fact.source === "work log" ? "Moved report" : "Edited report"}
          </>
        ) : (
          <>
            {fact.source} · {dateLabel(fact.at, now)}
          </>
        )}
        {untilLabel(fact, now)}
        {fact.pinned ? " · pinned" : ""}
        {!editing && fact.workLog?.itemId ? <ReportSource id={fact.id} /> : null}
      </div>
      {editing ? null : (
        <div className="acts">
          <Menu
            round
            align="end"
            label={<MoreHorizontal className="i s" />}
            triggerLabel={`Actions for: ${fact.text.slice(0, 40)}`}
            items={[
              {
                label: fact.pinned ? "Unpin" : "Pin",
                icon: <Pin className="i s" />,
                onSelect: () => client.send({ type: "fact.update", factId: fact.id, patch: { pinned: !fact.pinned } }),
              },
              {
                label: "Edit or move",
                icon: <Pencil className="i s" />,
                onSelect: () => {
                  setText(fact.text);
                  setScope(fact.scope);
                  setError(null);
                  setEditing(true);
                },
              },
              { type: "separator" },
              {
                label: "Forget",
                danger: true,
                icon: <Trash2 className="i s" />,
                onSelect: () => client.send({ type: "fact.remove", factId: fact.id }),
              },
            ]}
          />
        </div>
      )}
    </div>
  );
}

export function MemoryPage({ phone }: { phone: boolean }) {
  const { state } = useChitti();
  const now = useNow();
  const [scope, setScope] = useState<string>(TEAM);
  const [adding, setAdding] = useState("");
  const [history, setHistory] = useState(false);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const entries = Object.values(state.facts);
  const facts = entries.filter((f) => !f.workLog);
  const reports = entries.filter((f) => f.workLog);
  const ownFacts = facts.filter((f) => f.scope === scope);
  const work = reports.filter((f) => f.scope === scope);
  const bots = Object.values(state.bots).map((s) => s.bot);
  const waiting = latestImportDraft(state, now);
  const waitingCount = waiting ? importPreview(state, waiting).saving : 0;
  const words = query.trim().toLocaleLowerCase().split(/\s+/);
  const shown = (history ? work : ownFacts)
    .filter((f) => words.every((word) => f.text.toLocaleLowerCase().includes(word)))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || (b.workLog?.at ?? b.at) - (a.workLog?.at ?? a.at));
  const color = scope === TEAM ? "var(--ink3)" : `var(--${state.bots[scope]?.bot.color ?? "ink3"})`;
  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (!adding.trim()) return;
    const receipt = await client.send({ type: "fact.add", scope, text: adding.trim() });
    if (!receipt.ok) {
      setError(receipt.error);
      return;
    }
    setError(null);
    setAdding("");
  };
  const conversations = Object.values(state.bots).flatMap((s) => {
    const current = s.harness ? s.sessions[s.subscription ?? s.harness] : undefined;
    if (!current) return [];
    const pct = current.windowTokens ? Math.round((current.usedTokens / current.windowTokens) * 100) : null;
    return [{ bot: s.bot, pct, startedAt: current.startedAt }];
  });

  return (
    <div className="page">
      <div className="ph1">
        <h2 hidden={phone}>Memory</h2>
        <div className="stats">
          <span>
            <b>{facts.length}</b> facts
          </span>
          {reports.length ? (
            <span>
              <b>{reports.length}</b> {reports.length === 1 ? "report" : "reports"}
            </span>
          ) : null}
          <span>
            <b>{facts.filter((f) => now - f.at < WEEK).length}</b> new this week
          </span>
          <span>
            facts tidied at <b>3:00 AM</b>
          </span>
        </div>
      </div>

      {waiting ? (
        <button type="button" className="mi-waiting" onClick={() => navigate({ name: "memory", importId: waiting.id })}>
          <Download className="i s" />
          <span>
            <b>An import is waiting</b>
            <span>
              {waitingCount} {waitingCount === 1 ? "fact" : "facts"} from {waiting.source.name}. Nothing is saved yet.
            </span>
          </span>
          <em>Review</em>
        </button>
      ) : (
        <button type="button" className="mi-waiting" onClick={() => navigate({ name: "memory", importId: "new" })}>
          <Download className="i s" />
          <span>
            <b>Import facts</b>
            <span>From another assistant, a notes file or pasted text.</span>
          </span>
          <em>Import</em>
        </button>
      )}

      <div className="sec">
        <div className="scopes" role="tablist" aria-label="Whose memory">
          {[
            { id: TEAM, color: null as string | null },
            ...bots.map((b) => ({ id: b.id, color: b.color as string })),
          ].map((s) => (
            <button
              key={s.id}
              type="button"
              role="tab"
              aria-selected={scope === s.id}
              className={`scope${scope === s.id ? " on" : ""}`}
              onClick={() => {
                setScope(s.id);
                setQuery("");
              }}
            >
              {s.color ? <i className="dot" style={{ ["--c" as string]: `var(--${s.color})` }} /> : null}
              {s.id === TEAM ? "Everyone" : nameOf(state, s.id)}
            </button>
          ))}
        </div>
        <div className="memory-filter">
          <fieldset className="memory-kind" aria-label="Memory type">
            <button
              type="button"
              aria-pressed={!history}
              onClick={() => {
                setHistory(false);
                setQuery("");
              }}
            >
              Facts <span>{ownFacts.length}</span>
            </button>
            <button
              type="button"
              aria-pressed={history}
              onClick={() => {
                setHistory(true);
                setQuery("");
              }}
            >
              Work log <span>{work.length}</span>
            </button>
          </fieldset>
          <input
            type="search"
            className="in"
            aria-label={history ? "Search work log" : "Search facts"}
            placeholder={history ? "Search work log" : "Search facts"}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        {history ? (
          <p className="work-note">
            {scope === TEAM
              ? "All bots can read reports you move here."
              : `Only ${nameOf(state, scope)} can recall these replies. Sharing facts leaves this log private.`}
          </p>
        ) : null}
        <div>
          {shown.map((f) => (
            <FactRow key={f.id} fact={f} color={color} now={now} scopes={[TEAM, ...bots.map((b) => b.id)]} />
          ))}
          {!shown.length ? (
            <p className="meta pad">
              {query.trim()
                ? "No matches in this list."
                : history
                  ? scope === TEAM
                    ? "No reports shared with everyone."
                    : "No reports yet. After a quiet chat, this bot can save useful results here."
                  : "Nothing yet. Bots save facts here as they learn them, with where each came from."}
            </p>
          ) : null}
        </div>
        {error ? (
          <p className="err pad" role="alert">
            {error}
          </p>
        ) : null}
        {!history ? (
          <form className="addfact" onSubmit={add}>
            <Plus className="i s" />
            <input
              className="in"
              value={adding}
              onChange={(e) => setAdding(e.target.value)}
              placeholder={scope === TEAM ? "Tell every bot something" : `Tell ${scope} something`}
              maxLength={500}
              aria-label="Add a fact"
            />
          </form>
        ) : null}
      </div>

      {conversations.length ? (
        <div className="sec">
          <h3>
            Conversations<span>fresh at a long pause or 85%</span>
          </h3>
          {conversations.map((c) => (
            <div key={c.bot.id} className="goal">
              <div className="top">
                {botName(c.bot)}
                <span>
                  {c.pct === null ? "size unknown" : `${c.pct}%`} · fresh since {dateLabel(c.startedAt, now)}
                </span>
              </div>
              <div
                className="track"
                style={{
                  ["--p" as string]: `${c.pct ?? 0}%`,
                  ["--c" as string]: `var(--${c.bot.color})`,
                  ["--pace" as string]: "85%",
                }}
              >
                <i />
                <b />
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
