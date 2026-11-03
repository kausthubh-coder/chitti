import { botName } from "@chitti/core/bots.logic";
import { TEAM } from "@chitti/core/protocol";
import { summarize } from "@chitti/core/state.logic";
import { Brain, Check, ChevronRight, Pencil, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { navigate } from "../../lib/router";
import { client, useChitti } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { Brand } from "../../ui/Brand";
import { Bubble } from "../../ui/bubbles";
import { Routines } from "../routines/Routines";

type SharedSkill = { name: string; description: string };

function Rename({ botId, current, onDone }: { botId: string; current: string; onDone: () => void }) {
  const [name, setName] = useState(current);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    if (name.trim() === current) return onDone();
    const receipt = await client.send({ type: "bot.update", botId, patch: { name: name.trim() } });
    if (receipt.ok) onDone();
    else setError(receipt.error);
  };
  return (
    <span className="grow rename">
      <input
        className="in"
        value={name}
        maxLength={40}
        aria-label="Name"
        placeholder={botId}
        ref={(el) => el?.focus()}
        onChange={(e) => {
          setName(e.target.value);
          setError(null);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") save();
          if (e.key === "Escape") onDone();
        }}
        onBlur={save}
      />
      {error ? (
        <span className="err" role="alert">
          {error}
        </span>
      ) : (
        <span>Clear it to go back to {botId}</span>
      )}
    </span>
  );
}

function About({ botId, current }: { botId: string; current: string }) {
  const [editing, setEditing] = useState(false);
  const [about, setAbout] = useState(current);
  const cancelled = useRef(false);
  const save = () => {
    setEditing(false);
    if (cancelled.current) cancelled.current = false;
    else if (about.trim() !== current) client.send({ type: "bot.update", botId, patch: { about: about.trim() } });
  };
  if (!editing)
    return (
      <button
        type="button"
        className={`about${current ? "" : " empty"}`}
        aria-label={current ? `What it's for: ${current}. Edit` : "Add what it's for"}
        onClick={() => {
          setAbout(current);
          setEditing(true);
        }}
      >
        {current || "Add what it's for"}
      </button>
    );
  return (
    <textarea
      className="in ta about"
      value={about}
      maxLength={400}
      rows={2}
      aria-label="What it's for"
      placeholder="What this bot is for"
      ref={(el) => el?.focus()}
      onChange={(e) => setAbout(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          e.currentTarget.blur();
        }
        if (e.key === "Escape") {
          cancelled.current = true;
          e.currentTarget.blur();
        }
      }}
    />
  );
}

function Skills({ botId, chosen }: { botId: string; chosen: string[] }) {
  const [all, setAll] = useState<SharedSkill[] | null>(null);
  const [picking, setPicking] = useState(false);
  useEffect(() => {
    fetch("/api/skills")
      .then((r) => r.json())
      .then(setAll)
      .catch(() => setAll([]));
  }, []);
  const toggle = (name: string) =>
    client.send({
      type: "bot.update",
      botId,
      patch: { skills: chosen.includes(name) ? chosen.filter((n) => n !== name) : [...chosen, name] },
    });
  const shown = picking ? all : all?.filter((skill) => chosen.includes(skill.name));
  return (
    <div>
      <h4>
        Skills
        <button
          type="button"
          className="btn ico"
          aria-label={picking ? "Done choosing skills" : "Choose skills"}
          aria-expanded={picking}
          onClick={() => setPicking(!picking)}
        >
          {picking ? <Check className="i s" /> : <Pencil className="i s" />}
        </button>
      </h4>
      {picking ? (
        <p className="meta">Extra know-how it loads when a task needs it. Pick only what fits its job.</p>
      ) : null}
      {shown?.length ? (
        <div className="skills">
          {shown.map((skill) => (
            <button
              key={skill.name}
              type="button"
              className={`meth${chosen.includes(skill.name) ? " on" : ""}`}
              aria-pressed={chosen.includes(skill.name)}
              title={skill.description}
              onClick={() => toggle(skill.name)}
            >
              {skill.name}
            </button>
          ))}
        </div>
      ) : !all ? (
        <p className="meta">Loading…</p>
      ) : all.length ? (
        <button type="button" className="meta more" onClick={() => setPicking(true)}>
          None yet. Choose from {all.length} on this Mac
        </button>
      ) : (
        <p className="meta">No skills on this Mac.</p>
      )}
    </div>
  );
}

export function BotDetails({ botId, onClose }: { botId: string; onClose: () => void }) {
  const { state } = useChitti();
  const s = state.bots[botId];
  const [instructions, setInstructions] = useState(s?.bot.instructions ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [renaming, setRenaming] = useState(false);
  if (!s) return null;
  const name = botName(s.bot);
  const facts = Object.values(state.facts);
  const mine = facts.filter((f) => f.scope === botId).length;
  const shared = facts.filter((f) => f.scope === TEAM).length;
  const savedInstructions = s.bot.instructions ?? "";
  const remove = async () => {
    const receipt = await client.send({ type: "bot.delete", botId });
    if (receipt.ok) {
      onClose();
      navigate({ name: "home" });
    }
  };
  return (
    <aside className="pane" aria-label={`${name} details`}>
      <div className="phead">
        <Avatar bot={s.bot} status={summarize(s).status} size={56} />
        {renaming ? (
          <Rename botId={botId} current={s.bot.name ?? ""} onDone={() => setRenaming(false)} />
        ) : (
          <span className="grow">
            <b>
              {name}
              <button type="button" className="btn ico" aria-label={`Rename ${name}`} onClick={() => setRenaming(true)}>
                <Pencil className="i s" />
              </button>
            </b>
            <About key={s.bot.about} botId={botId} current={s.bot.about} />
          </span>
        )}
        <button type="button" className="btn ico" onClick={onClose} aria-label="Close">
          <X className="i" />
        </button>
      </div>
      <div>
        <h4>Instructions</h4>
        <textarea
          className="in ta instructions"
          rows={3}
          maxLength={12000}
          aria-label="Instructions"
          value={instructions}
          onChange={(e) => {
            setInstructions(e.target.value);
            setSaved(false);
          }}
          placeholder="How this bot should work, what to check, and when to ask you."
        />
        {instructions !== savedInstructions ? (
          <div className="acts">
            <Bubble
              type="button"
              className="btn pri"
              onClick={async () => {
                const receipt = await client.send({ type: "bot.update", botId, patch: { instructions } });
                setError(receipt.ok ? null : receipt.error);
                setSaved(receipt.ok);
              }}
            >
              Save instructions
            </Bubble>
            <button
              type="button"
              className="btn ghost"
              onClick={() => {
                setInstructions(savedInstructions);
                setError(null);
              }}
            >
              Cancel
            </button>
          </div>
        ) : saved ? (
          <p className="meta" role="status">
            Saved. It uses them from its next message.
          </p>
        ) : null}
        {error ? (
          <p className="err" role="alert">
            {error}
          </p>
        ) : null}
      </div>
      <Routines botId={botId} />
      <div>
        <h4>Can use</h4>
        {s.bot.apps.length ? (
          <div className="brands">
            {s.bot.apps.map((k) => (
              <Brand key={k} name={k.split("/")[0] ?? k} small />
            ))}
          </div>
        ) : (
          <p className="meta">Nothing yet.</p>
        )}
      </div>
      <Skills botId={botId} chosen={s.bot.skills} />
      <div>
        <h4>Remembers</h4>
        <button type="button" className="lrow wide" onClick={() => navigate({ name: "memory" })}>
          <Brain className="i s" />
          <span className="grow">
            {mine ? `${mine} ${mine === 1 ? "fact" : "facts"} of its own` : "Nothing of its own yet"}
            <span>
              plus {shared} that every bot shares
              {s.bot.memoryFrom?.length ? `, and reads ${s.bot.memoryFrom.join(", ")}` : ""}
            </span>
          </span>
          <ChevronRight className="i s" />
        </button>
      </div>
      <div className="danger">
        {confirming ? (
          <div className="acts">
            <Bubble type="button" className="btn pri" onClick={remove}>
              Delete {name} and its chat
            </Bubble>
            <button type="button" className="btn ghost" onClick={() => setConfirming(false)}>
              Keep it
            </button>
          </div>
        ) : (
          <button type="button" className="btn ghost del" onClick={() => setConfirming(true)}>
            <Trash2 className="i s" />
            Delete bot
          </button>
        )}
      </div>
    </aside>
  );
}
