import { askOf } from "@chitti/core/ask.logic";
import { botName } from "@chitti/core/bots.logic";
import { timeLabel } from "@chitti/core/chat.logic";
import type { ChatItemOf } from "@chitti/core/protocol";
import type { BotRow } from "@chitti/core/state.logic";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useChitti } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { useAnswer } from "../chat/Card";

const TAP_GUARD_MS = 600;
const CHOICES_HEIGHT = 100;

const spills = (el: Element | null) => el !== null && el.scrollHeight > el.clientHeight + 2;

export function Spot({
  row,
  card,
  size,
  now,
  onOpen,
  onSkip,
  onAnswer,
}: {
  row: BotRow;
  card: ChatItemOf<"card">;
  size: number;
  now: number;
  onOpen: () => void;
  onSkip: () => void;
  onAnswer: () => void;
}) {
  const { state } = useChitti();
  const { busy, error, answer } = useAnswer(card);
  const root = useRef<HTMLElement>(null);
  const since = useRef(performance.now());
  const [sent, setSent] = useState("");
  const [asking, setAsking] = useState(false);
  const [fits, setFits] = useState(true);
  const ask = askOf(card.card, card.botId, state, now);
  const name = botName(row.state.bot);
  const choices = card.card.type === "question";
  const closed = row.card?.id !== card.id;
  useEffect(() => setAsking(true), []);
  useLayoutEffect(() => {
    const spot = root.current;
    if (!spot) return;
    let width = 0;
    const measure = () => {
      if (spot.clientWidth === width) return;
      width = spot.clientWidth;
      setFits(true);
      requestAnimationFrame(check);
    };
    const check = () => {
      const answers = spot.querySelector(".answers");
      const tall = choices && answers !== null && answers.scrollHeight > CHOICES_HEIGHT;
      if (tall || spills(spot.querySelector(".q")) || spills(spot.querySelector(".facts"))) setFits(false);
    };
    check();
    const resized = new ResizeObserver(measure);
    width = spot.clientWidth;
    resized.observe(spot);
    return () => resized.disconnect();
  }, [choices]);
  const more = choices
    ? `See ${ask.answers.length} choices`
    : card.card.type === "approval"
      ? "Read it all"
      : "Open the chat";
  return (
    <section className="spot" aria-label={`${name} is waiting for you`} ref={root}>
      <button type="button" className="sface" data-chat={row.id} aria-label={`Open ${name}`} onClick={onOpen}>
        <Avatar bot={row.state.bot} face={asking ? "need" : "resting"} size={size} />
      </button>
      <button type="button" className="stext" tabIndex={-1} onClick={onOpen}>
        <span className="who">
          <span className="ell">{name}</span>
          <time>{timeLabel(card.at, now)}</time>
        </span>
        <span className="q">{ask.title}</span>
        {ask.facts ? <span className="facts">{ask.facts}</span> : null}
        {ask.detail ? <span className="bought ell">{ask.detail}</span> : null}
      </button>
      <button type="button" className="skip" aria-label={`Skip ${name} for now`} onClick={onSkip}>
        Skip
      </button>
      <div className={`answers${choices && fits ? " choices" : ""}`}>
        {fits && ask.answers.length && !state.cards[card.id]?.editing ? (
          ask.answers.map(({ key, label, yes, answer: value }) => (
            <button
              key={key}
              type="button"
              className={yes ? "yes" : undefined}
              disabled={busy || closed}
              aria-busy={busy && sent === key}
              onClick={() => {
                if (performance.now() - since.current < TAP_GUARD_MS) return;
                onAnswer();
                setSent(key);
                void answer(value);
              }}
            >
              {label}
            </button>
          ))
        ) : (
          <button type="button" className="yes" onClick={onOpen}>
            {more}
          </button>
        )}
      </div>
      {error ? (
        <p className="err" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
