import type { ThreadDetail, ThreadQuestion } from "@chitti/core/protocol";
import {
  answersAtOnce,
  askAnswers,
  NO_ANSWERS,
  pickOption,
  type ThreadAct,
  typeAnswer,
} from "@chitti/core/threadView.logic";
import { Check } from "lucide-react";
import { useState } from "react";
import { Bubble } from "../../ui/bubbles";

type Ask = NonNullable<ThreadDetail["ask"]>;

export function ThreadAsk({ ask, busy, act }: { ask: Ask; busy: boolean; act: ThreadAct }) {
  return (
    <section className="t3-ask" aria-label="The thread needs you">
      {ask.kind === "approval" ? (
        <Approval ask={ask} busy={busy} act={act} />
      ) : (
        <Questions ask={ask} busy={busy} act={act} />
      )}
    </section>
  );
}

function Approval({ ask, busy, act }: { ask: Ask; busy: boolean; act: ThreadAct }) {
  return (
    <>
      <b>{ask.text}?</b>
      {ask.command ? <pre>{ask.command}</pre> : null}
      <div className="acts">
        <Bubble
          type="button"
          className="btn press"
          disabled={busy}
          onClick={() => act("answer", { ask: ask.id, decision: "decline" })}
        >
          Don't allow
        </Bubble>
        <Bubble
          type="button"
          className="btn pri press"
          disabled={busy}
          onClick={() => act("answer", { ask: ask.id, decision: "accept" })}
        >
          Allow
        </Bubble>
      </div>
    </>
  );
}

function Questions({ ask, busy, act }: { ask: Ask; busy: boolean; act: ThreadAct }) {
  const [draft, setDraft] = useState(NO_ANSWERS);
  const only = answersAtOnce(ask.questions);
  const answers = askAnswers(ask.questions, draft);
  const pick = (question: ThreadQuestion, label: string) => {
    if (only) void act("answer", { ask: ask.id, answers: { [question.id]: label } });
    else setDraft(pickOption(draft, question, label));
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (answers) void act("answer", { ask: ask.id, answers });
      }}
    >
      {ask.questions.map((q) => (
        <fieldset key={q.id} disabled={busy}>
          <legend>{q.question}</legend>
          {q.options.map((option) => {
            const on = (draft.picked[q.id] ?? []).includes(option.label);
            return (
              <button
                type="button"
                className="t3-option"
                key={option.label}
                aria-pressed={only ? undefined : on}
                onClick={() => pick(q, option.label)}
              >
                <span>
                  <b>{option.label}</b>
                  {option.detail ? <span>{option.detail}</span> : null}
                </span>
                {on ? <Check className="i s" aria-hidden /> : null}
              </button>
            );
          })}
          <input
            className="in"
            placeholder={q.options.length ? "Or type your own answer" : "Type your answer"}
            aria-label={`Your own answer to: ${q.question}`}
            value={draft.typed[q.id] ?? ""}
            onChange={(e) => setDraft(typeAnswer(draft, q, e.target.value))}
          />
        </fieldset>
      ))}
      {!only || answers ? (
        <div className="acts">
          <Bubble type="submit" className="btn pri press" disabled={busy || !answers}>
            {busy ? "Sending…" : "Send answer"}
          </Bubble>
        </div>
      ) : null}
    </form>
  );
}
