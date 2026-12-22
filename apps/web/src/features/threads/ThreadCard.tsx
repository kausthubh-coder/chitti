import { threadCard } from "@chitti/core/t3Card.logic";
import { ChevronRight } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { navigate } from "../../lib/router";
import { useChitti, useNow } from "../../lib/store";
import { Buttons } from "../chat/Card";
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
  if (!thread) return <p className="ev">{fallback}</p>;
  const view = threadCard(thread, now);
  const open = () => navigate({ name: "bot", botId: thread.botId, thread: threadId });
  const send = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!text.trim() || !(await act("reply", { text: text.trim() }))) return;
    setText("");
    setReplying(false);
  };
  const { ask } = thread;
  const { next, stage } = view;
  const mayReply = view.tone !== "need" || stage === "waiting";
  const buttons = () => {
    if (replying)
      return (
        <form className="cfield" onSubmit={send}>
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
          <Buttons
            no="Cancel"
            yes="Send"
            busy={busy === "reply"}
            off={!text.trim()}
            onNo={() => setReplying(false)}
            onYes={() => void send()}
          />
        </form>
      );
    if (stage === "question" && ask?.question && ask.options) {
      const { id, question, options } = ask;
      return (
        <div className="cops">
          {options.map((label, i) => (
            <button
              type="button"
              className="cop"
              key={label}
              disabled={busy !== null}
              onClick={() => act("answer", { ask: id, answers: { [question]: label } })}
            >
              <i>{String.fromCharCode(65 + i)}</i>
              <span>{label}</span>
            </button>
          ))}
        </div>
      );
    }
    if (stage === "question") return <Buttons yes="Answer" onYes={open} />;
    if (stage === "approval" && ask) {
      const decide = (decision: "accept" | "decline") => act("answer", { ask: ask.id, decision });
      return (
        <Buttons
          no="Don't allow"
          yes="Allow"
          busy={busy !== null}
          onNo={() => decide("decline")}
          onYes={() => decide("accept")}
        />
      );
    }
    const reply = () => setReplying(true);
    if (next)
      return (
        <Buttons
          no={mayReply ? "Reply" : undefined}
          yes={next.label}
          busy={busy === next.action}
          onNo={reply}
          onYes={() => act(next.action, {})}
        />
      );
    return mayReply ? (
      <div className="cbtns one">
        <button type="button" className="cbtn" onClick={reply}>
          Reply
        </button>
      </div>
    ) : null;
  };
  return (
    <article className={`acard t3card tone-${view.tone}`} aria-label={`Coding thread ${view.title}: ${view.status}`}>
      <p className="cwho">
        Coding in <bdi>{view.project}</bdi> <span className="t3-status">{view.status}</span>
      </p>
      <button type="button" className="ct t3-title" onClick={open}>
        <bdi>{view.title}</bdi>
        <ChevronRight className="i s" aria-hidden />
      </button>
      <p className="cd" aria-live="polite">
        {view.line}
      </p>
      <ThreadFacts view={view} />
      {view.ago ? <p className="cwho">{view.ago}</p> : null}
      {buttons()}
      {view.canStop && !replying ? (
        <button type="button" className="cmore" disabled={busy !== null} onClick={() => act("stop", {})}>
          {busy === "stop" ? "Stopping" : "Stop"}
        </button>
      ) : null}
      {error ? (
        <p role="alert" className="cwarn">
          {error}
        </p>
      ) : null}
    </article>
  );
}
