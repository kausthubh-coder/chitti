import type { SharedSkill } from "@chitti/core/protocol";
import { Check, ChevronDown, Plus, Search, X } from "lucide-react";
import { useEffect, useState } from "react";
import { client } from "../../lib/store";
import "./skills.css";

function SkillTile() {
  return (
    <span className="sktile" aria-hidden="true">
      /
    </span>
  );
}

function Chosen({ skill, onRemove }: { skill: SharedSkill; onRemove: () => void }) {
  const [open, setOpen] = useState(false);
  const bundled = skill.bundledSkills.length;
  return (
    <li className="skrow">
      <SkillTile />
      <span className="grow">
        <b>{skill.name}</b>
        {skill.description ? <span className="desc">{skill.description}</span> : null}
        {skill.typedOnly || bundled ? (
          <span className="sktags">
            {skill.typedOnly ? <span className="sktag">Runs when you type /{skill.name}</span> : null}
            {bundled ? (
              <button type="button" className="sktag more" aria-expanded={open} onClick={() => setOpen(!open)}>
                Comes with {bundled} skills
                <ChevronDown className="i s" />
              </button>
            ) : null}
          </span>
        ) : null}
        {open ? (
          <span className="bundle">
            {skill.bundledSkills.map((name) => (
              <span key={name} className="meth">
                {name}
              </span>
            ))}
          </span>
        ) : null}
      </span>
      <button type="button" className="btn ico" aria-label={`Remove ${skill.name}`} title="Remove" onClick={onRemove}>
        <X className="i s" />
      </button>
    </li>
  );
}

function Picker({
  all,
  chosen,
  onToggle,
  onDone,
}: {
  all: SharedSkill[];
  chosen: string[];
  onToggle: (name: string) => void;
  onDone: () => void;
}) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const byName = all.filter((s) => s.name.toLowerCase().includes(q));
  const shown = q
    ? [...byName, ...all.filter((s) => !byName.includes(s) && s.description.toLowerCase().includes(q))]
    : all;
  return (
    <div className="skpick">
      <div className="sksearch">
        <Search className="i s" />
        <input
          type="search"
          value={query}
          aria-label="Search skills"
          placeholder={`Search ${all.length} skills`}
          ref={(el) => {
            if (el && matchMedia("(pointer: fine)").matches) el.focus({ preventScroll: true });
          }}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") onDone();
          }}
        />
      </div>
      {shown.length ? (
        <ul className="sklist">
          {shown.map((skill) => {
            const on = chosen.includes(skill.name);
            return (
              <li key={skill.name}>
                <button
                  type="button"
                  className={`skopt${on ? " on" : ""}`}
                  aria-pressed={on}
                  onClick={() => onToggle(skill.name)}
                >
                  <SkillTile />
                  <span className="grow">
                    <b>
                      {skill.name}
                      {skill.typedOnly ? <span className="sktag">Type to run</span> : null}
                      {skill.bundledSkills.length ? <span className="sktag">+{skill.bundledSkills.length}</span> : null}
                    </b>
                    {skill.description ? <span className="desc">{skill.description}</span> : null}
                  </span>
                  <span className="skcheck" aria-hidden="true">
                    {on ? <Check className="i s" strokeWidth={3} /> : null}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="meta skempty">No skill matches “{query}”.</p>
      )}
    </div>
  );
}

export function Skills({ botId, chosen }: { botId: string; chosen: string[] }) {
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
  const mine = (all ?? []).filter((skill) => chosen.includes(skill.name));
  return (
    <div className="skillset">
      <h4>
        Skills
        {all?.length ? (
          <button
            type="button"
            className={`btn ${picking ? "pri skdone" : "ico"}`}
            aria-label={picking ? "Done choosing skills" : "Add skills"}
            aria-expanded={picking}
            onClick={() => setPicking(!picking)}
          >
            {picking ? "Done" : <Plus className="i s" />}
          </button>
        ) : null}
      </h4>
      <p className="meta">Adding a skill leaves access unchanged.</p>
      {picking && all ? (
        <Picker all={all} chosen={chosen} onToggle={toggle} onDone={() => setPicking(false)} />
      ) : !all ? (
        <p className="meta">Loading…</p>
      ) : mine.length ? (
        <>
          <ul className="skrows">
            {mine.map((skill) => (
              <Chosen key={skill.name} skill={skill} onRemove={() => toggle(skill.name)} />
            ))}
          </ul>
          <p className="meta skhint">Type / in chat to run one.</p>
        </>
      ) : all.length ? (
        <button type="button" className="skadd" onClick={() => setPicking(true)}>
          <span className="sktile" aria-hidden="true">
            <Plus className="i s" />
          </span>
          <span className="grow">
            <b>Add skills</b>
            <span className="desc">Pick from {all.length} in your library. Type / in chat to run one.</span>
          </span>
        </button>
      ) : (
        <p className="meta">No skills on this Mac.</p>
      )}
    </div>
  );
}
