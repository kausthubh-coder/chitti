import { threadCard } from "@chitti/core/t3Card.logic";
import { ChevronRight, Code2 } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { navigate } from "../../lib/router";
import { useChitti, useNow } from "../../lib/store";
import { Bubble } from "../../ui/bubbles";
import { ThreadFacts } from "./ThreadFacts";
import { useThreadAct } from "./threadApi";
import "./threadCard.css";

export function ThreadCard({ threadId, fallback }: { threadId: string; fallback: string }) {
  const { state } = useChitti();
  const now = useNow(30_000);
  const [replying, setReplying] = useState(false);
  const [text, setText] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  const { busy, error, act } = useThreadAct(threadId);
  useEffect(() => {
    if (replying) field.current?.focus({ preventScroll: true });
  }, [replying]);
  const thread = state.t3Threads[threadId];
  if (!thread) return <div className="note">{fallback}</div>;
  const view = threadCard(thread, now);
  const open = () => navigate({ name: "bot", botId: thread.botId, thread: threadId });
  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (!text.trim() || !(await act("reply", { text: text.trim() }))) return;
    setText("");
    setReplying(false);
  };
  const { ask } = thread;
  const answers = view.stage === "question" && ask?.question && ask.options ? ask.options : null;
  const next = view.next;
  return (
    <article className={`msg card t3card tone-${view.tone}`} aria-label={`Coding thread ${view.title}: ${view.status}`}>
      <div className="t3-head">
        <Code2 className="i s" aria-hidden />
        <span className="t3-where">
          Coding in <bdi>{view.project}</bdi>
        </span>
        <span className="t3-status">
          <i aria-hidden />
          {view.status}
        </span>
      </div>
      <button type="button" className="t t3-title" onClick={open}>
        <bdi>{view.title}</bdi>
        <ChevronRight className="i s" aria-hidden />
      </button>
      <p className="t3-line" aria-live="polite">
        {view.line}
      </p>
      <ThreadFacts view={view} />
      <p className="t3-meta">
        {view.meta.map((part) => (
          <span key={part}>{part}</span>
        ))}
      </p>
      {replying ? (
        <form className="t3-reply" onSubmit={send}>
          <textarea
            className="in ta"
            rows={2}
            maxLength={12000}
            placeholder="Message this thread"
            aria-label={`Message ${view.title}`}
            value={text}
            ref={field}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) void send(e);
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
          {answers?.map((label) => (
            <Bubble
              type="button"
              className="btn press"
              key={label}
              disabled={busy !== null}
              onClick={() => act("answer", { ask: ask!.id, answers: { [ask!.question!]: label } })}
            >
              {label}
            </Bubble>
          ))}
          {view.stage === "question" && !answers ? (
            <Bubble type="button" className="btn pri press" onClick={open}>
              Answer
            </Bubble>
          ) : null}
          {view.stage === "approval" && ask ? (
            <>
              <Bubble
                type="button"
                className="btn pri press"
                disabled={busy !== null}
                onClick={() => act("answer", { ask: ask.id, decision: "accept" })}
              >
                Allow
              </Bubble>
              <Bubble
                type="button"
                className="btn press"
                disabled={busy !== null}
                onClick={() => act("answer", { ask: ask.id, decision: "decline" })}
              >
                Don't allow
              </Bubble>
            </>
          ) : null}
          {next ? (
            <Bubble
              type="button"
              className="btn pri press"
              disabled={busy !== null}
              onClick={() => act(next.action, {})}
            >
              {next.label}
            </Bubble>
          ) : null}
          {view.tone === "need" && view.stage !== "waiting" ? null : (
            <Bubble type="button" className="btn press" onClick={() => setReplying(true)}>
              Reply
            </Bubble>
          )}
          {view.canStop ? (
            <Bubble type="button" className="btn ghost press" disabled={busy !== null} onClick={() => act("stop", {})}>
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
