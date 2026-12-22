import { botName } from "@chitti/core/bots.logic";
import { CODING_MODES, modeLabel } from "@chitti/core/coding.logic";
import type { BotState, T3Thread, ThreadDetail, ThreadItem } from "@chitti/core/protocol";
import { modelLabel, threadCard, threadInProgress } from "@chitti/core/t3Card.logic";
import { composerHint, filesLine, openMergeCard, stepsLine, type ThreadAct } from "@chitti/core/threadView.logic";
import {
  ArrowUp,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronLeft,
  CircleAlert,
  FileDiff,
  FileSearch,
  Globe,
  ListChecks,
  PencilLine,
  SquareTerminal,
  Wrench,
} from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { navigate } from "../../lib/router";
import { useChitti, useNow } from "../../lib/store";
import { Bubble } from "../../ui/bubbles";
import { Markdown } from "../../ui/Markdown";
import { Card } from "../chat/Cards";
import { ThreadAsk } from "./ThreadAsk";
import { Delta, ThreadFacts } from "./ThreadFacts";
import { threadPath, useThreadAct, useThreadDetail } from "./threadApi";
import "./threadView.css";

const STEP_ICON = {
  command: SquareTerminal,
  tool: Wrench,
  search: FileSearch,
  edit: PencilLine,
  browse: Globe,
  think: Wrench,
  you: Check,
};

const NEAR_END_PX = 120;

export function ThreadView({ botId, threadId, phone }: { botId: string; threadId: string; phone: boolean }) {
  const { state, hasState } = useChitti();
  const thread = state.t3Threads[threadId];
  const bot = state.bots[botId];
  const back = () => navigate({ name: "bot", botId });
  if (!thread || !bot || thread.botId !== botId)
    return (
      <Shell phone={phone} label="Coding thread">
        <Head phone={phone} onBack={back} />
        <div className="hello">
          <b>{hasState ? "This thread is gone" : "Loading…"}</b>
        </div>
      </Shell>
    );
  return <Thread key={threadId} thread={thread} bot={bot} phone={phone} onBack={back} />;
}

function Shell({ phone, label, children }: { phone: boolean; label: string; children: ReactNode }) {
  return (
    <section className={`threadview ${phone ? "pscreen" : "col"}`} aria-label={label}>
      {children}
    </section>
  );
}

function Head({ phone, onBack, children }: { phone: boolean; onBack: () => void; children?: ReactNode }) {
  return (
    <header className={phone ? "tv-head phone" : "tv-head"}>
      <Bubble type="button" className="fab" onClick={onBack} aria-label="Back to the chat">
        <ChevronLeft className="i" />
      </Bubble>
      {children}
    </header>
  );
}

function Thread({
  thread,
  bot,
  phone,
  onBack,
}: {
  thread: T3Thread;
  bot: BotState;
  phone: boolean;
  onBack: () => void;
}) {
  const { state } = useChitti();
  const now = useNow(30_000);
  const { detail, problem, reload } = useThreadDetail(thread);
  const { busy, error, act } = useThreadAct(thread.id, reload);
  const view = threadCard(thread, now);
  const working = threadInProgress(thread);
  const mergeCard = openMergeCard(state, thread);
  const scroll = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const count = (detail?.items.length ?? 0) + (mergeCard ? 1 : 0);
  useLayoutEffect(() => {
    void count;
    const el = scroll.current;
    if (el && atEnd.current) el.scrollTop = el.scrollHeight;
  }, [count]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector("dialog[open]")) onBack();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [onBack]);
  const { next } = view;
  const todo = working && detail?.todo.length ? detail.todo : null;
  return (
    <Shell phone={phone} label={`Coding thread ${thread.title}`}>
      <Head phone={phone} onBack={onBack}>
        <div className="tv-title">
          <h2 title={thread.title}>{thread.title}</h2>
          <p className={`tv-status tone-${view.tone}`} role="status">
            <i aria-hidden />
            {view.status}
            <span> · {view.project}</span>
          </p>
        </div>
        {view.canStop ? (
          <Bubble type="button" className="btn press" disabled={busy !== null} onClick={() => act("stop", {})}>
            {busy === "stop" ? "Stopping…" : "Stop"}
          </Bubble>
        ) : null}
        {view.link ? (
          <a className="fab tv-open" href={view.link} target="_blank" rel="noreferrer" aria-label="Open in T3 Code">
            <ArrowUpRight className="i" />
          </a>
        ) : null}
      </Head>
      <div
        className="scroll"
        ref={scroll}
        onScroll={(e) => {
          const el = e.currentTarget;
          atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_END_PX;
        }}
      >
        <div className="tv-body">
          {detail?.earlier ? <p className="tv-note">Earlier messages are in T3 Code.</p> : null}
          {detail ? (
            <>
              {detail.items.map((item, index) => (
                <Item
                  key={item.id}
                  item={item}
                  botName={botName(bot.bot)}
                  working={working && index === detail.items.length - 1}
                />
              ))}
              {working && !detail.ask && detail.items.at(-1)?.kind !== "steps" ? (
                <p className="tv-working shimmer">{view.stage === "queued" ? "Next in line" : "Working"}</p>
              ) : null}
              {!working && detail.files.length ? <Files threadId={thread.id} files={detail.files} /> : null}
            </>
          ) : problem ? null : (
            <p className="tv-note">Loading the thread…</p>
          )}
          {problem ? (
            <div className="tv-problem" role="alert">
              <p>{problem}</p>
              <button type="button" className="btn" onClick={reload}>
                Try again
              </button>
            </div>
          ) : null}
          {mergeCard ? (
            <Card
              item={{
                kind: "card",
                id: mergeCard.id,
                botId: mergeCard.botId,
                card: mergeCard.card,
                at: mergeCard.postedAt ?? now,
                answer: null,
              }}
              working={false}
            />
          ) : null}
        </div>
      </div>
      <footer className="tv-foot">
        <div className="tv-dock">
          {error ? (
            <p role="alert" className="err">
              {error}
            </p>
          ) : null}
          {detail?.ask ? (
            <ThreadAsk key={detail.ask.id} ask={detail.ask} busy={busy !== null} act={act} />
          ) : (
            <div className="tv-strip">
              {todo ? <Todo todo={todo} /> : <ThreadFacts view={view} />}
              {next && !mergeCard ? (
                <Bubble
                  type="button"
                  className="btn pri press"
                  disabled={busy !== null}
                  onClick={() => act(next.action, {})}
                >
                  {next.label}
                </Bubble>
              ) : null}
            </div>
          )}
          {detail?.ask?.kind === "question" ? null : (
            <Composer thread={thread} reachable={!problem || detail !== null} busy={busy === "reply"} act={act} />
          )}
          <Settings thread={thread} models={detail?.models ?? []} busy={busy !== null} act={act} />
        </div>
      </footer>
    </Shell>
  );
}

function Item({ item, botName, working }: { item: ThreadItem; botName: string; working: boolean }) {
  switch (item.kind) {
    case "message":
      return item.who === "agent" ? (
        <div className="tv-agent">
          <Markdown text={item.text} />
        </div>
      ) : (
        <Said who={item.who} botName={botName} text={item.text} />
      );
    case "steps":
      return <Steps item={item} working={working} />;
    case "answered":
      return (
        <div className="tv-answered">
          <span>{item.asked}</span>
          <b>{item.answer}</b>
        </div>
      );
    case "plan":
      return (
        <article className="tv-plan">
          <h3>
            <ListChecks className="i s" aria-hidden />
            Plan
          </h3>
          <Markdown text={item.text} />
        </article>
      );
    case "notice":
      return (
        <p className={item.bad ? "tv-note bad" : "tv-note"}>
          {item.bad ? <CircleAlert className="i s" aria-hidden /> : null}
          {item.text}
        </p>
      );
  }
}

const LONG_CHARS = 420;

function Said({ who, botName, text }: { who: "you" | "bot"; botName: string; text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > LONG_CHARS || text.split("\n").length > 8;
  return (
    <div className="tv-said">
      <span className="who">{who === "you" ? "You" : botName}</span>
      <div className={`msg${who === "you" ? " me" : ""}${long && !open ? " cut" : ""}`}>
        <Markdown text={text} />
      </div>
      {long ? (
        <button type="button" className="tv-more" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Show less" : "Show all"}
        </button>
      ) : null}
    </div>
  );
}

function Steps({ item, working }: { item: Extract<ThreadItem, { kind: "steps" }>; working: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="tv-steps">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className={working ? "shimmer" : undefined}>{stepsLine(item, working)}</span>
        <ChevronDown className="i s" aria-hidden />
      </button>
      {open ? (
        <ol>
          {item.steps.map((step, index) => {
            const Icon = STEP_ICON[step.kind];
            return (
              <li key={`${step.at}-${index}`} className={step.failed ? "failed" : undefined}>
                <Icon className="i s" aria-hidden />
                <span>{step.title}</span>
                {step.failed ? <em>Failed</em> : null}
              </li>
            );
          })}
        </ol>
      ) : null}
    </div>
  );
}

function Todo({ todo }: { todo: ThreadDetail["todo"] }) {
  const [open, setOpen] = useState(false);
  const now = todo.find((t) => t.status === "running") ?? todo.find((t) => t.status === "pending");
  const done = todo.filter((t) => t.status === "completed").length;
  return (
    <div className="tv-steps tv-todo">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <b>
          {done} of {todo.length}
        </b>
        <span>{now ? now.text : "All steps done"}</span>
        <ChevronDown className="i s" aria-hidden />
      </button>
      {open ? (
        <ol>
          {todo.map((step, index) => (
            <li key={`${index}-${step.text}`} className={step.status}>
              {step.status === "completed" ? <Check className="i s" aria-hidden /> : <i aria-hidden />}
              <span>{step.text}</span>
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}

function Files({ threadId, files }: { threadId: string; files: ThreadDetail["files"] }) {
  const [open, setOpen] = useState<string | null>(null);
  const total = files.reduce(
    (sum, f) => ({ additions: sum.additions + f.additions, deletions: sum.deletions + f.deletions }),
    { additions: 0, deletions: 0 },
  );
  return (
    <section className="tv-files" aria-label="Files changed">
      <h3>
        <FileDiff className="i s" aria-hidden />
        <span className="grow">{filesLine(files)}</span>
        <Delta {...total} />
      </h3>
      {files.map((file) => {
        const slash = file.path.lastIndexOf("/") + 1;
        const expanded = open === file.path;
        return (
          <div key={file.path}>
            <button type="button" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : file.path)}>
              <span className="path">
                <bdi>
                  <span>{file.path.slice(0, slash)}</span>
                  {file.path.slice(slash)}
                </bdi>
              </span>
              {file.change === "changed" ? null : <em>{file.change}</em>}
              <Delta additions={file.additions} deletions={file.deletions} />
              <ChevronDown className="i s" aria-hidden />
            </button>
            {expanded ? <Diff threadId={threadId} path={file.path} /> : null}
          </div>
        );
      })}
    </section>
  );
}

function Diff({ threadId, path }: { threadId: string; path: string }) {
  const [lines, setLines] = useState<string[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    const request = new AbortController();
    fetch(`${threadPath(threadId)}/diff?path=${encodeURIComponent(path)}`, {
      signal: request.signal,
      cache: "no-store",
    })
      .then(async (response) => {
        const body = (await response.json()) as { lines?: string[]; error?: string };
        if (body.lines) setLines(body.lines);
        else setProblem(body.error ?? "Couldn't load this file.");
      })
      .catch(() => {
        if (!request.signal.aborted) setProblem("Couldn't load this file.");
      });
    return () => request.abort();
  }, [threadId, path]);
  if (problem) return <p className="tv-note">{problem}</p>;
  if (!lines) return <p className="tv-note">Loading…</p>;
  return (
    <pre className="tv-diff">
      {lines.map((line, index) => (
        <span
          key={`${index}-${line.slice(0, 12)}`}
          className={
            line.startsWith("+") ? "plus" : line.startsWith("-") ? "minus" : line.startsWith("@@") ? "hunk" : ""
          }
        >
          {line || " "}
          {"\n"}
        </span>
      ))}
    </pre>
  );
}

function Composer({
  thread,
  reachable,
  busy,
  act,
}: {
  thread: T3Thread;
  reachable: boolean;
  busy: boolean;
  act: ThreadAct;
}) {
  const [text, setText] = useState("");
  const area = useRef<HTMLTextAreaElement>(null);
  const hint = composerHint(thread, reachable);
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = text ? `${Math.min(el.scrollHeight, 200)}px` : "";
  }, [text]);
  const send = async (event: FormEvent) => {
    event.preventDefault();
    const message = text.trim();
    if (!message || busy) return;
    if (await act("reply", { text: message })) setText("");
  };
  return (
    <form className="tv-composer" onSubmit={send}>
      <textarea
        ref={area}
        rows={1}
        maxLength={12000}
        value={text}
        placeholder={hint}
        aria-label={hint}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) void send(e);
        }}
      />
      <button type="submit" className="tv-send press" aria-label="Send" disabled={!text.trim() || busy}>
        <ArrowUp className="i" />
      </button>
    </form>
  );
}

function Settings({
  thread,
  models,
  busy,
  act,
}: {
  thread: T3Thread;
  models: ThreadDetail["models"];
  busy: boolean;
  act: ThreadAct;
}) {
  const current = models.find((m) => m.id === thread.model);
  const efforts = current?.efforts ?? [];
  return (
    <div className="tv-settings">
      {current && thread.model ? (
        <label>
          <select
            aria-label="Model"
            disabled={busy}
            value={thread.model}
            onChange={(e) => {
              const picked = models.find((m) => m.id === e.target.value);
              const effort = picked?.efforts.some((o) => o.id === thread.effort) ? thread.effort : undefined;
              void act("model", { model: e.target.value, ...(effort ? { effort } : {}) });
            }}
          >
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
      ) : thread.model ? (
        <span>{modelLabel(thread.model)}</span>
      ) : null}
      {current && efforts.length ? (
        <label>
          <select
            aria-label="Effort"
            disabled={busy}
            value={thread.effort ?? ""}
            onChange={(e) => act("model", { model: current.id, effort: e.target.value })}
          >
            {thread.effort ? null : <option value="">Default effort</option>}
            {efforts.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {thread.mode ? (
        <span title={CODING_MODES.find((m) => m.value === thread.mode)?.detail}>{modeLabel(thread.mode)}</span>
      ) : null}
      {thread.worktree ? <span className="tree">{thread.worktree}</span> : null}
    </div>
  );
}
