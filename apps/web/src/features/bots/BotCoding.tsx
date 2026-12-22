import {
  botThreads,
  CODING_MODES,
  codingAccessOf,
  codingCommand,
  codingSwitch,
  projectsLabel,
  toggleProject,
} from "@chitti/core/coding.logic";
import type { Bot, CodingAccess, CodingMode } from "@chitti/core/protocol";
import { threadCard } from "@chitti/core/t3Card.logic";
import { SegmentedControl } from "bubli";
import { Check, ChevronRight, Code2, FolderGit2, Hand, Play, ShieldCheck } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { navigate } from "../../lib/router";
import { useChitti, useNow } from "../../lib/store";
import { useRestView } from "../../lib/useRestView";
import { useSave } from "./BotAccess";
import "./botCoding.css";

const RECENT = 4;

export function BotCoding({ bot }: { bot: Bot }) {
  const { state } = useChitti();
  const now = useNow(30_000);
  const { online, busy, error, save } = useSave();
  const [open, setOpen] = useState<"projects" | "start" | null>(null);
  const { on, hint, command } = codingSwitch(state, bot);
  const access = codingAccessOf(bot);
  const pick = (coding: CodingAccess) => save(codingCommand(bot.id, coding));
  const mode = CODING_MODES.find((m) => m.value === access.mode)!;
  const threads = botThreads(state, bot.id).slice(0, RECENT);
  const toggle = (section: "projects" | "start") => setOpen(open === section ? null : section);
  return (
    <section className="sec bot-coding" aria-labelledby={`coding-${bot.id}`}>
      <h3 id={`coding-${bot.id}`}>Coding</h3>
      <div className="panel">
        <div className="prrow setting">
          <div className="pr">
            <Code2 className="i" aria-hidden />
            <span className="grow">
              <b>Coding work</b>
              <span>{hint}</span>
            </span>
          </div>
          <SegmentedControl
            aria-label="Coding work"
            value={on ? "on" : "off"}
            items={[
              { key: "on", label: "On" },
              { key: "off", label: "Off" },
            ]}
            onValueChange={(value) => {
              if ((value === "on") !== on) void save(command);
            }}
          />
        </div>
        {on ? (
          <>
            <div className="prrow setting">
              <div className="pr">
                <Hand className="i" aria-hidden />
                <span className="grow">
                  <b>Starting work</b>
                  <span>{access.unasked ? "Starts without asking you" : "Shows you a card before it starts"}</span>
                </span>
              </div>
              <SegmentedControl
                aria-label="Starting work"
                value={access.unasked ? "allow" : "ask"}
                items={[
                  { key: "ask", label: "Ask" },
                  { key: "allow", label: "Allow" },
                ]}
                onValueChange={(value) => {
                  if ((value === "allow") !== access.unasked) void pick({ ...access, unasked: value === "allow" });
                }}
              />
            </div>
            <label className="prrow setting wide">
              <span className="pr">
                <ShieldCheck className="i" aria-hidden />
                <span className="grow">
                  <b>Thread permissions</b>
                  <span>{mode.detail}. Applies to new threads</span>
                </span>
              </span>
              <select
                className="in"
                disabled={busy || !online}
                value={access.mode}
                onChange={(e) => pick({ ...access, mode: e.target.value as CodingMode })}
              >
                {CODING_MODES.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
            <div>
              <button
                type="button"
                className="access-toggle group"
                aria-expanded={open === "projects"}
                onClick={() => toggle("projects")}
              >
                <FolderGit2 className="i" aria-hidden />
                <b className="grow">Projects</b>
                <span className="value">{projectsLabel(access)}</span>
                <ChevronRight className="i s" aria-hidden />
              </button>
              {open === "projects" ? <Projects access={access} disabled={busy || !online} onPick={pick} /> : null}
            </div>
            <div>
              <button
                type="button"
                className="access-toggle group"
                aria-expanded={open === "start"}
                onClick={() => toggle("start")}
              >
                <Play className="i" aria-hidden />
                <b className="grow">Start a thread yourself</b>
                <ChevronRight className="i s" aria-hidden />
              </button>
              {open === "start" ? <StartWork bot={bot} access={access} /> : null}
            </div>
          </>
        ) : null}
        {threads.map((thread) => {
          const view = threadCard(thread, now);
          return (
            <button
              type="button"
              className="pr"
              key={thread.id}
              onClick={() => navigate({ name: "bot", botId: bot.id, thread: thread.id })}
            >
              <span className="grow">
                <b>{view.title}</b>
                <span>
                  {view.project} · {view.status}
                </span>
              </span>
              <ChevronRight className="i s" aria-hidden />
            </button>
          );
        })}
      </div>
      {on ? <p className="meta">Merging always asks you first. It can only see threads it started.</p> : null}
      {error ? (
        <p className="err" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}

function useProjects() {
  const { data, failed, loading, retry } = useRestView<{ projects: string[] }>(null, "/api/t3/projects");
  return { projects: data?.projects ?? [], failed, loading, retry };
}

function Projects({
  access,
  disabled,
  onPick,
}: {
  access: CodingAccess;
  disabled: boolean;
  onPick: (next: CodingAccess) => void;
}) {
  const { projects, failed, loading, retry } = useProjects();
  const known = [...new Set([...projects, ...(access.projects ?? [])])].sort();
  const row = (label: string, on: boolean, next: CodingAccess) => (
    <button
      type="button"
      aria-pressed={on}
      className="project"
      key={label}
      disabled={disabled}
      onClick={() => onPick(next)}
    >
      <span className="grow">{label}</span>
      {on ? <Check className="i s" aria-hidden /> : null}
    </button>
  );
  return (
    <div className="access-list">
      {failed ? (
        <button type="button" className="btn" onClick={retry}>
          Couldn't load projects. Try again
        </button>
      ) : null}
      {loading && !projects.length ? <p>Loading projects…</p> : null}
      {row("All projects, including new ones", access.projects === null, {
        ...access,
        projects: access.projects === null ? [] : null,
      })}
      {known.map((project) =>
        row(
          project,
          access.projects === null || access.projects.includes(project),
          toggleProject(access, project, known),
        ),
      )}
    </div>
  );
}

function StartWork({ bot, access }: { bot: Bot; access: CodingAccess }) {
  const { projects, failed } = useProjects();
  const offered = access.projects ?? projects;
  const [project, setProject] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const first = offered[0];
  useEffect(() => {
    if (!project && first) setProject(first);
  }, [project, first]);
  const start = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/t3/threads", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ botId: bot.id, project, text }),
      });
      const result = (await response.json()) as { ok: boolean; threadId?: string; error?: string };
      if (result.threadId) navigate({ name: "bot", botId: bot.id, thread: result.threadId });
      else setError(result.error ?? "T3 Code didn't start it.");
    } catch {
      setError("Couldn't reach Chitti. Try again.");
    }
    setBusy(false);
  };
  return (
    <form className="access-list start-work" onSubmit={start}>
      <label>
        Project
        <select className="in" value={project} onChange={(e) => setProject(e.target.value)}>
          {offered.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
      </label>
      <label>
        What to do
        <textarea
          className="in ta"
          rows={4}
          maxLength={12000}
          placeholder="The goal, and how to tell it's done"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      {error || failed ? (
        <p className="err" role="alert">
          {error ?? "Couldn't load projects."}
        </p>
      ) : null}
      <button type="submit" className="btn pri" disabled={busy || !project || text.trim().length < 10}>
        {busy ? "Starting…" : "Start"}
      </button>
    </form>
  );
}
