import { threadCard } from "@chitti/core/t3Card.logic";
import { ArrowUpRight, Code2, GitPullRequest } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { useChitti, useNow } from "../../lib/store";
import { Bubble } from "../../ui/bubbles";
import "./threadCard.css";

async function postThread(threadId: string, action: "reply" | "stop", text?: string): Promise<string | null> {
  try {
    const response = await fetch(`/api/t3/threads/${encodeURIComponent(threadId)}/${action}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(text === undefined ? {} : { text }),
      cache: "no-store",
    });
    const result = (await response.json()) as { ok: boolean; error?: string };
    return result.ok ? null : (result.error ?? "T3 Code didn't take it.");
  } catch {
    return "Couldn't reach Chitti. Try again.";
  }
}

export function ThreadCard({ threadId, fallback }: { threadId: string; fallback: string }) {
  const { state } = useChitti();
  const now = useNow(30_000);
  const [replying, setReplying] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<"reply" | "stop" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (replying) field.current?.focus({ preventScroll: true });
  }, [replying]);
  const thread = state.t3Threads[threadId];
  if (!thread) return <div className="note">{fallback}</div>;
  const view = threadCard(thread, now);
  const act = async (action: "reply" | "stop", body?: string) => {
    if (busy) return;
    setBusy(action);
    setError(null);
    const failed = await postThread(threadId, action, body);
    setBusy(null);
    if (failed) setError(failed);
    else if (action === "reply") {
      setText("");
      setReplying(false);
    }
  };
  const send = (event: FormEvent) => {
    event.preventDefault();
    if (text.trim()) void act("reply", text.trim());
  };
  return (
    <article className={`msg card t3card tone-${view.tone}`} aria-label={`T3 thread ${view.title}: ${view.status}`}>
      <div className="t3-head">
        <Code2 className="i s" aria-hidden />
        <span className="t3-where">
          T3 · <bdi>{view.project}</bdi>
        </span>
        <span className="t3-status">
          <i aria-hidden />
          {view.status}
        </span>
      </div>
      <p className="t t3-title">
        <bdi>{view.title}</bdi>
      </p>
      <p className="t3-line" aria-live="polite">
        {view.line}
      </p>
      <p className="t3-meta">
        {view.meta.map((part) => (
          <span key={part}>{part}</span>
        ))}
        {view.pr ? (
          <a className="t3-pr" href={view.pr.url} target="_blank" rel="noreferrer">
            <GitPullRequest className="i s" aria-hidden />
            {view.pr.label}
          </a>
        ) : null}
      </p>
      {replying ? (
        <form className="t3-reply" onSubmit={send}>
          <textarea
            className="in ta"
            rows={2}
            maxLength={12000}
            placeholder={`Reply to ${view.title}`}
            aria-label={`Reply to ${view.title}`}
            value={text}
            ref={field}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) send(e);
              if (e.key === "Escape") setReplying(false);
            }}
          />
          <div className="acts">
            <Bubble type="button" className="btn press" disabled={busy === "reply"} onClick={() => setReplying(false)}>
              Cancel
            </Bubble>
            <Bubble type="submit" className="btn pri press" disabled={!text.trim() || busy === "reply"}>
              {busy === "reply" ? "Sending…" : "Send"}
            </Bubble>
          </div>
        </form>
      ) : (
        <div className="acts">
          {view.link ? (
            <a className="btn press" href={view.link} target="_blank" rel="noreferrer">
              Open in T3
              <ArrowUpRight className="i s" aria-hidden />
            </a>
          ) : null}
          <Bubble
            type="button"
            className={`btn press${view.tone === "need" ? " pri" : ""}`}
            onClick={() => setReplying(true)}
          >
            Reply
          </Bubble>
          {view.canStop ? (
            <Bubble type="button" className="btn ghost press" disabled={busy === "stop"} onClick={() => act("stop")}>
              {busy === "stop" ? "Stopping…" : "Stop"}
            </Bubble>
          ) : null}
        </div>
      )}
      {error ? (
        <p role="alert" className="err">
          {error}
        </p>
      ) : null}
    </article>
  );
}
