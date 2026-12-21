import { type Bot, type SharedSkill, SkillReview } from "@chitti/core/protocol";
import { isSkillName } from "@chitti/core/skillInvocation.logic";
import { skillTitle } from "@chitti/core/skillMenu.logic";
import { Check, ChevronDown, Pencil, Plus, Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { client } from "../../lib/store";
import "./skills.css";

function SkillTile() {
  return (
    <span className="sktile" aria-hidden="true">
      /
    </span>
  );
}

function Chosen({ bot, skill, onRemove }: { bot: Bot; skill: SharedSkill; onRemove: () => void }) {
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState<{ previous: string | null; text: string } | null>(null);
  const [issue, setIssue] = useState("");
  const [pending, setPending] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const name = skill.name;
  const title = skillTitle(name, bot.skillTitles);
  const bundled = skill.bundledSkills.length;
  const editing = edit !== null;
  useEffect(() => {
    if (editing) field.current?.select();
  }, [editing]);
  const close = () => {
    setEdit(null);
    setIssue("");
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  };
  if (edit)
    return (
      <li className="skrow">
        <form
          className="skrename"
          onSubmit={async (e) => {
            e.preventDefault();
            if (pending) return;
            const text = edit.text.trim();
            setPending(true);
            const result = await client.send({
              type: "skill.rename",
              botId: bot.id,
              createdAt: bot.createdAt,
              name,
              expected: edit.previous,
              title: text && text !== skillTitle(name) ? text : null,
            });
            setPending(false);
            if (!result.ok) {
              setIssue(result.error);
              return;
            }
            close();
          }}
        >
          <label>
            Display name
            <input
              ref={field}
              maxLength={80}
              value={edit.text}
              disabled={pending}
              placeholder={skillTitle(name)}
              onChange={(event) => setEdit({ ...edit, text: event.target.value })}
              onKeyDown={(event) => {
                if (event.key === "Escape" && !event.nativeEvent.isComposing) {
                  event.stopPropagation();
                  event.preventDefault();
                  close();
                }
              }}
            />
          </label>
          <p className="meta">
            The command stays <code>/{name}</code>. Clear the name to reset it.
          </p>
          {issue ? <p role="alert">{issue}</p> : null}
          <div>
            <button type="button" className="btn" disabled={pending} onClick={close}>
              Cancel
            </button>
            <button type="submit" className="btn pri" disabled={pending}>
              {pending ? "Saving…" : "Save name"}
            </button>
          </div>
        </form>
      </li>
    );
  return (
    <li className="skrow">
      <SkillTile />
      <span className="grow">
        <b>{title}</b>
        {isSkillName(skill.name) && !skill.typedOnly ? <code className="skcommand">/{skill.name}</code> : null}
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
      <button
        ref={trigger}
        type="button"
        className="btn ico"
        title="Rename"
        aria-label={`Rename ${name}`}
        onClick={() => setEdit({ previous: bot.skillTitles?.find((t) => t.name === name)?.title ?? null, text: title })}
      >
        <Pencil className="i s" />
      </button>
      <button type="button" className="btn ico" aria-label={`Remove ${skill.name}`} title="Remove" onClick={onRemove}>
        <X className="i s" />
      </button>
    </li>
  );
}

function Review({
  skill,
  onBack,
  onAdd,
}: {
  skill: SharedSkill;
  onBack: () => void;
  onAdd: (revision: string) => Promise<void>;
}) {
  const [review, setReview] = useState<SkillReview | null>(null);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/skills/review?name=${encodeURIComponent(skill.name)}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const data = SkillReview.parse(await response.json());
        if (!controller.signal.aborted) setReview(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [skill.name]);
  return (
    <section className="skreview" aria-label="Review skill files">
      <div className="grow">
        <b>{skillTitle(skill.name)}</b>
        {isSkillName(skill.name) ? <code className="skcommand">/{skill.name}</code> : null}
      </div>
      <p className="meta">
        This bot will use the whole folder, including future changes. Adding it won’t run the skill.
      </p>
      {review ? (
        <>
          <span className="meta">{review.partial ? "This list shows only some of the files." : "Text files"}</span>
          <ul>
            {review.files.map((path) => (
              <li key={path}>{path}</li>
            ))}
          </ul>
        </>
      ) : (
        <p className="meta" role="status">
          {failed ? "Couldn’t open this folder. Go back and choose the skill again." : "Reading the file list…"}
        </p>
      )}
      <div className="skactions">
        <button type="button" className="btn ghost" disabled={pending} onClick={onBack}>
          Back
        </button>
        <button
          type="button"
          className="btn pri"
          disabled={!review || pending}
          onClick={async () => {
            if (!review) return;
            setPending(true);
            try {
              await onAdd(review.revision);
            } finally {
              setPending(false);
            }
          }}
        >
          {pending ? "Adding…" : "Add skill"}
        </button>
      </div>
    </section>
  );
}

function Picker({
  titles,
  all,
  chosen,
  onToggle,
  onDone,
  clearIssue,
}: {
  titles: Bot["skillTitles"];
  all: SharedSkill[];
  chosen: string[];
  onToggle: (name: string, revision?: string) => Promise<boolean>;
  onDone: () => void;
  clearIssue: () => void;
}) {
  const [query, setQuery] = useState("");
  const [review, setReview] = useState<SharedSkill | null>(null);
  const q = query.trim().normalize("NFC").toLowerCase();
  const byName = all.filter(
    (s) =>
      s.name.normalize("NFC").toLowerCase().includes(q) ||
      skillTitle(s.name, titles).normalize("NFC").toLowerCase().includes(q),
  );
  const shown = q
    ? [...byName, ...all.filter((s) => !byName.includes(s) && s.description.toLowerCase().includes(q))]
    : all;
  if (review && !chosen.includes(review.name))
    return (
      <Review
        key={review.name}
        skill={review}
        onBack={() => {
          clearIssue();
          setReview(null);
        }}
        onAdd={async (revision) => {
          if (await onToggle(review.name, revision)) setReview(null);
        }}
      />
    );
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
                  onClick={() => {
                    if (on) void onToggle(skill.name);
                    else setReview(skill);
                  }}
                >
                  <SkillTile />
                  <span className="grow">
                    <b>
                      {skillTitle(skill.name, titles)}
                      {skill.typedOnly ? <span className="sktag">Type to run</span> : null}
                      {skill.bundledSkills.length ? <span className="sktag">+{skill.bundledSkills.length}</span> : null}
                    </b>
                    {isSkillName(skill.name) ? <code className="skcommand">/{skill.name}</code> : null}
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

export function Skills({ bot }: { bot: Bot }) {
  const { id: botId, skills: chosen, createdAt } = bot;
  const [issue, setIssue] = useState<string | null>(null);
  const [all, setAll] = useState<SharedSkill[] | null>(null);
  const [picking, setPicking] = useState(false);
  useEffect(() => {
    fetch("/api/skills")
      .then((r) => r.json())
      .then(setAll)
      .catch(() => setAll([]));
  }, []);
  const toggle = async (name: string, revision?: string) => {
    setIssue(null);
    const result = await client.send({
      type: "bot.update",
      botId,
      patch: { skills: revision ? [...chosen, name] : chosen.filter((n) => n !== name) },
      skillGuard: { name, createdAt, revision },
    });
    if (!result.ok) setIssue(result.error);
    return result.ok;
  };
  const mine = (all ?? []).filter((skill) => chosen.includes(skill.name));
  return (
    <section className="sec skillset" aria-label="Skills">
      <h3>
        Skills
        {all?.length ? (
          <button
            type="button"
            className={`btn ${picking ? "pri skdone" : "ico"}`}
            aria-label={picking ? "Done choosing skills" : "Add skills"}
            aria-expanded={picking}
            onClick={() => {
              setIssue(null);
              setPicking(!picking);
            }}
          >
            {picking ? "Done" : <Plus className="i s" />}
          </button>
        ) : null}
      </h3>
      <p className="meta">Adding a skill leaves app permissions unchanged.</p>
      {issue ? (
        <p className="meta" role="alert">
          {issue}
        </p>
      ) : null}
      {picking && all ? (
        <Picker
          titles={bot.skillTitles}
          all={all}
          chosen={chosen}
          onToggle={toggle}
          clearIssue={() => setIssue(null)}
          onDone={() => {
            setPicking(false);
            setIssue(null);
          }}
        />
      ) : !all ? (
        <p className="meta">Loading…</p>
      ) : mine.length ? (
        <>
          <ul className="skrows">
            {mine.map((skill) => (
              <Chosen key={skill.name} bot={bot} skill={skill} onRemove={() => toggle(skill.name)} />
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
    </section>
  );
}
