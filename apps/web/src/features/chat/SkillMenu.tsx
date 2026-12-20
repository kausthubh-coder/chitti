import type { Bot, SharedSkill } from "@chitti/core/protocol";
import { type SkillOption, skillOptions } from "@chitti/core/skillMenu.logic";
import { useEffect, useState } from "react";
import "./composer.css";

let library: Promise<SharedSkill[]> | null = null;
const loadLibrary = () => {
  library ??= fetch("/api/skills")
    .then((r) => (r.ok ? (r.json() as Promise<SharedSkill[]>) : []))
    .catch(() => {
      library = null;
      return [];
    });
  return library;
};

export function useSkillOptions(botId: string, query: string | null, titles: Bot["skillTitles"]): SkillOption[] {
  const open = query !== null;
  const [loaded, setLoaded] = useState<{ installed: string[]; shared: SharedSkill[] } | null>(null);
  useEffect(() => {
    if (!open) {
      setLoaded(null);
      return;
    }
    const controller = new AbortController();
    Promise.all([
      fetch(`/api/bots/${botId}/skills`, { signal: controller.signal }).then((r) =>
        r.ok ? (r.json() as Promise<string[]>) : [],
      ),
      loadLibrary(),
    ])
      .then(([installed, shared]) => {
        if (!controller.signal.aborted) setLoaded({ installed, shared });
      })
      .catch(() => {});
    return () => controller.abort();
  }, [botId, open]);
  return open && loaded ? skillOptions(loaded.installed, loaded.shared, query, titles) : [];
}

function Name({ name, query }: { name: string; query: string }) {
  const at = query ? name.normalize("NFC").toLowerCase().indexOf(query.normalize("NFC").toLowerCase()) : -1;
  if (at < 0 || name.length !== name.normalize("NFC").length || query.length !== query.normalize("NFC").length)
    return <b>/{name}</b>;
  return (
    <b>
      /{name.slice(0, at)}
      <mark>{name.slice(at, at + query.length)}</mark>
      {name.slice(at + query.length)}
    </b>
  );
}

export function SkillMenu({
  id,
  options,
  query,
  active,
  onHover,
  onPick,
}: {
  id: string;
  options: SkillOption[];
  query: string;
  active: number;
  onHover: (index: number) => void;
  onPick: (name: string) => void;
}) {
  useEffect(() => {
    document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [id, active]);
  const row = (o: SkillOption, i: number) => (
    <button
      key={o.name}
      id={`${id}-${i}`}
      type="button"
      role="option"
      tabIndex={-1}
      aria-selected={i === active}
      className="sopt"
      onPointerMove={() => onHover(i)}
      onPointerDown={(e) => e.preventDefault()}
      onClick={() => onPick(o.name)}
    >
      <span className="stile" aria-hidden="true">
        /
      </span>
      <span className="grow">
        {o.title ? <b>{o.title}</b> : null}
        <Name name={o.name} query={query} />
        {o.builtIn ? null : <span>{o.description || "No description"}</span>}
      </span>
      {o.bundled ? <span className="skit">+{o.bundled} skills</span> : null}
    </button>
  );
  const chosen = options.filter((o) => !o.builtIn);
  const builtIn = options.filter((o) => o.builtIn);
  return (
    <div className="skillmenu">
      <div className="slist" role="listbox" id={id} aria-label="Skills">
        {chosen.map((o, i) => row(o, i))}
        {builtIn.length ? (
          <p className={`slabel${chosen.length ? " split" : ""}`} aria-hidden="true">
            Built into Chitti
          </p>
        ) : null}
        {builtIn.map((o, i) => row(o, chosen.length + i))}
      </div>
      <p className="shint" aria-hidden="true">
        <kbd>↑</kbd>
        <kbd>↓</kbd> choose <kbd>Tab</kbd> pick <kbd>Esc</kbd> close
      </p>
    </div>
  );
}
