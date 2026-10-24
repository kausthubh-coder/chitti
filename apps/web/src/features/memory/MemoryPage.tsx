import { type Fact, TEAM } from "@chitti/core/protocol";
import { Check, Pencil, Pin, Plus, Trash2, X } from "lucide-react";
import { type FormEvent, useState } from "react";
import { client, useChitti, useNow } from "../../lib/store";

const WEEK = 7 * 86_400_000;

function dateLabel(at: number, now: number) {
  if (now - at < 86_400_000 && new Date(at).toDateString() === new Date(now).toDateString()) return "today";
  return new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function FactRow({ fact, color, now }: { fact: Fact; color: string; now: number }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(fact.text);
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (text.trim() && text.trim() !== fact.text)
      client.send({ type: "fact.update", factId: fact.id, patch: { text: text.trim() } });
    setEditing(false);
  };
  return (
    <div className={`fact${fact.pinned ? " pinned" : ""}`}>
      <i className="dot" style={{ ["--c" as string]: color }} />
      {editing ? (
        <form onSubmit={save} className="factedit">
          <input className="in" value={text} onChange={(e) => setText(e.target.value)} aria-label="Edit fact" />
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
        {fact.source} · {dateLabel(fact.at, now)}
        {fact.pinned ? " · pinned" : ""}
      </div>
      {editing ? null : (
        <div className="acts">
          <button
            type="button"
            className={`btn ico${fact.pinned ? " on" : ""}`}
            aria-label={fact.pinned ? "Unpin" : "Pin"}
            aria-pressed={fact.pinned}
            onClick={() => client.send({ type: "fact.update", factId: fact.id, patch: { pinned: !fact.pinned } })}
          >
            <Pin className="i s" />
          </button>
          <button type="button" className="btn ico" aria-label="Edit" onClick={() => setEditing(true)}>
            <Pencil className="i s" />
          </button>
          <button
            type="button"
            className="btn ico"
            aria-label="Forget"
            onClick={() => client.send({ type: "fact.remove", factId: fact.id })}
          >
            <Trash2 className="i s" />
          </button>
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
  const facts = Object.values(state.facts);
  const bots = Object.values(state.bots).map((s) => s.bot);
  const shown = facts
    .filter((f) => f.scope === scope)
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.at - a.at);
  const color = scope === TEAM ? "var(--ink3)" : `var(--${state.bots[scope]?.bot.color ?? "ink3"})`;
  const proposals = Object.values(state.tidy);
  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!adding.trim()) return;
    client.send({ type: "fact.add", scope, text: adding.trim() });
    setAdding("");
  };
  const conversations = Object.values(state.bots).flatMap((s) => {
    const current = s.harness ? s.sessions[s.harness] : undefined;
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
          <span>
            <b>{facts.filter((f) => now - f.at < WEEK).length}</b> new this week
          </span>
          <span>
            tidied nightly at <b>3:00 AM</b>
          </span>
        </div>
      </div>

      {proposals.map((p) => {
        const old = p.factIds.map((id) => state.facts[id]).filter(Boolean) as Fact[];
        return (
          <div key={p.id} className="review">
            <b>
              {p.kind === "merge"
                ? `Last night's tidy wants to merge ${old.length} facts`
                : p.kind === "forget"
                  ? "Last night's tidy wants to forget this"
                  : "Last night's tidy wants to reword this"}
            </b>
            <div>
              {old
                .filter((f) => f.text !== p.text)
                .map((f) => (
                  <div key={f.id}>
                    <s>{f.text}</s>
                  </div>
                ))}
              {p.text ? <div>{p.text}</div> : null}
            </div>
            <div className="acts">
              <button
                type="button"
                className="btn pri"
                onClick={() => client.send({ type: "tidy.resolve", proposalId: p.id, accept: true })}
              >
                {p.kind === "merge" ? "Merge" : p.kind === "forget" ? "Forget" : "Reword"}
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => client.send({ type: "tidy.resolve", proposalId: p.id, accept: false })}
              >
                {p.kind === "merge" ? "Keep both" : "Keep it"}
              </button>
            </div>
          </div>
        );
      })}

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
              onClick={() => setScope(s.id)}
            >
              {s.color ? <i className="dot" style={{ ["--c" as string]: `var(--${s.color})` }} /> : null}
              {s.id === TEAM ? "Everyone" : s.id}
            </button>
          ))}
        </div>
        <div>
          {shown.map((f) => (
            <FactRow key={f.id} fact={f} color={color} now={now} />
          ))}
          {!shown.length ? (
            <p className="meta pad">Nothing yet. Bots save facts here as they learn them, with where each came from.</p>
          ) : null}
        </div>
        <form className="addfact" onSubmit={add}>
          <Plus className="i s" />
          <input
            className="in"
            value={adding}
            onChange={(e) => setAdding(e.target.value)}
            placeholder={scope === TEAM ? "Tell every bot something" : `Tell ${scope} something`}
            aria-label="Add a fact"
          />
        </form>
      </div>

      {conversations.length ? (
        <div className="sec">
          <h3>
            Conversations<span>a fresh session starts after a long pause or at 85%</span>
          </h3>
          {conversations.map((c) => (
            <div key={c.bot.id} className="goal">
              <div className="top">
                {c.bot.id}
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
