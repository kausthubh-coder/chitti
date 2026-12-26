import type { OpenAsk } from "@chitti/core/chatRows.logic";
import type { CardState } from "@chitti/core/protocol";
import {
  ANSWER_FIELD,
  inOwnWords,
  OTHERS_SHOWN,
  type Question,
  questionLine,
  questionOf,
  waitingOn,
} from "@chitti/core/questions.logic";
import type { Choice } from "@chitti/core/shortcuts.logic";
import { type RefObject, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLanding } from "../../lib/reveal";
import { client } from "../../lib/store";
import { Markdown } from "../../ui/Markdown";
import { Buttons, ListCard, OpenCard, Problem, useAnswer, useShown, WhoAsked } from "./Card";
import { Clip } from "./CardFacts";
import type { DraftStore } from "./drafts";

export function AskCard({ ask, draft }: { ask: OpenAsk; draft?: DraftStore | undefined }) {
  const { id, key, cards, questions } = ask;
  if (questions) return <QuestionCard cards={cards} draft={draft} />;
  return key ? <ListCard ask={{ id, key, cards }} /> : <OpenCard card={cards[0]!} />;
}

const focusCard = (card: RefObject<HTMLElement | null>) => card.current?.focus({ preventScroll: true });

const never = () => () => {};

function QuestionCard({ cards, draft }: { cards: CardState[]; draft: DraftStore | undefined }) {
  const [openId, setOpenId] = useState(cards[0]!.id);
  const [all, setAll] = useState(false);
  const within = useRef<HTMLElement>(null);
  const asked = cards.find(({ id }) => id === openId) ?? cards[0]!;
  useEffect(() => setOpenId(asked.id), [asked.id]);
  useLanding(setOpenId);
  useShown(cards.map(({ id }) => id).join(" "));
  const others = cards.filter((card) => card !== asked);
  const shown = all ? others : others.slice(0, OTHERS_SHOWN);
  const question = questionOf(asked.card)!;
  return (
    <section ref={within} tabIndex={-1} className="acard" aria-label={question.prompt}>
      <Current
        key={asked.id}
        within={within}
        asked={asked}
        question={question}
        line={questionLine(asked, cards)}
        draft={draft}
      />
      {others.length ? (
        <div className="cqs">
          {shown.map(({ id, card, waiter }) => {
            const { length } = waitingOn(waiter);
            return (
              <button
                key={id}
                type="button"
                className="cq"
                onClick={() => {
                  setOpenId(id);
                  focusCard(within);
                }}
              >
                <b className="ell">{questionOf(card)!.prompt}</b>
                {length ? <span>{length} waiting</span> : null}
              </button>
            );
          })}
          {others.length > shown.length ? (
            <button type="button" className="cq more" onClick={() => setAll(true)}>
              {others.length - shown.length} more
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function Current({
  within,
  asked,
  question,
  line,
  draft,
}: {
  within: RefObject<HTMLElement | null>;
  asked: CardState;
  question: Question;
  line: string;
  draft: DraftStore | undefined;
}) {
  const { prompt, body, hint, options } = question;
  const { busy, error, answer } = useAnswer(asked);
  const saved = { id: asked.id, botId: asked.botId, at: asked.postedAt ?? 0 };
  const [text, setText] = useState(() => String(client.prompts.read(saved).draft[ANSWER_FIELD] ?? ""));
  const [typing, setTyping] = useState(!options.length || Boolean(text));
  const [picked, setPicked] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const pick = (key: string) => {
    setPicked(key);
    void answer({ type: "option", key });
  };
  const own = String.fromCharCode(65 + options.length);
  const write = () => {
    setTyping(true);
    requestAnimationFrame(() => box.current?.focus());
  };
  const latest = useRef({ pick, write });
  latest.current = { pick, write };
  useEffect(() => {
    if (!draft || busy || !options.length) return;
    const choices: Choice[] = typing ? options : [...options, { key: own, label: "Something else", own: true }];
    const give = (key: string) => (key === own ? latest.current.write() : latest.current.pick(key));
    return draft.ask({ cardId: asked.id, choices, give });
  }, [draft, busy, options, typing, own, asked.id]);
  const letter = useSyncExternalStore(draft?.subscribe ?? never, () => draft?.read().letter);
  const marked = letter?.cardId === asked.id ? letter.key : error ? null : picked;
  useEffect(() => {
    const card = within.current;
    if (!card || !options.length) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.target instanceof Element && event.target.closest("input,textarea,select,dialog,[contenteditable]"))
        return;
      const key = event.key.toUpperCase();
      if (options.some((option) => option.key === key)) {
        focusCard(within);
        latest.current.pick(key);
      } else if (key === own) {
        event.preventDefault();
        latest.current.write();
      }
    };
    card.addEventListener("keydown", onKey);
    return () => card.removeEventListener("keydown", onKey);
  }, [within, options, own]);
  const close = () => answer({ type: "dismissed" });
  const send = () => (text.trim() ? void answer(inOwnWords(text)) : box.current?.focus());
  const notNow =
    typing || busy ? null : (
      <button type="button" className="cnot" onClick={close}>
        Not now
      </button>
    );
  return (
    <div id={`request-${asked.id}`}>
      <WhoAsked asked={asked} />
      {line ? (
        <p className="cqline">
          <span>{line}</span>
          {notNow}
        </p>
      ) : null}
      <div className="cqask">
        <p className="ct">{prompt}</p>
        {line ? null : notNow}
      </div>
      {body ? (
        <div className="ctext">
          <Clip text={body}>
            <Markdown text={body} botId={asked.botId} />
          </Clip>
        </div>
      ) : null}
      {options.length ? (
        <div className="cops">
          {options.map((option) => (
            <button
              key={option.key}
              type="button"
              className={marked === option.key ? "cop on" : "cop"}
              disabled={busy}
              onClick={() => pick(option.key)}
            >
              <i>{option.key}</i>
              <span>{option.label}</span>
            </button>
          ))}
          {typing ? null : (
            <button
              type="button"
              className={marked === own ? "cop else on" : "cop else"}
              disabled={busy}
              onClick={write}
            >
              <i>{own}</i>
              <span>Something else</span>
            </button>
          )}
        </div>
      ) : null}
      {typing ? (
        <form
          className="cqown"
          onSubmit={(event) => {
            event.preventDefault();
            send();
          }}
        >
          <textarea
            ref={box}
            className="in ta"
            rows={1}
            maxLength={4000}
            aria-label={prompt}
            placeholder={hint ?? "Your answer"}
            value={text}
            disabled={busy}
            onChange={(event) => {
              setText(event.target.value);
              client.prompts.save(saved, { step: 0, draft: { [ANSWER_FIELD]: event.target.value } });
            }}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
              event.preventDefault();
              send();
            }}
          />
          <Buttons no="Not now" yes="Send" busy={busy} off={!text.trim()} onNo={close} onYes={send} />
        </form>
      ) : null}
      <Problem error={error} />
    </div>
  );
}
