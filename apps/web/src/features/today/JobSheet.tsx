import { nameOf } from "@chitti/core/bots.logic";
import { activity, cardAsked } from "@chitti/core/chat.logic";
import type { Step } from "@chitti/core/protocol";
import { summarize } from "@chitti/core/state.logic";
import { clock, holderLine, jobOf, minutesLabel, screenHolder } from "@chitti/core/today.logic";
import {
  Brain,
  Clock,
  FileText,
  Globe,
  Hand,
  type LucideIcon,
  Search,
  Square,
  SquareTerminal,
  Wrench,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { navigate } from "../../lib/router";
import { client, useChitti, useNow } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { Bubble } from "../../ui/bubbles";
import { Card } from "../chat/Cards";
import { takeOver } from "../screen/screenStore";

const STEP_ICON: Record<Step["kind"], LucideIcon> = {
  command: SquareTerminal,
  tool: Wrench,
  search: Search,
  edit: FileText,
  browse: Globe,
  think: Brain,
  you: Hand,
};

function WaitingBox({ botId, itemId }: { botId: string; itemId: string }) {
  const { state } = useChitti();
  const [error, setError] = useState<string | null>(null);
  const card = state.cards[itemId];
  if (!card) return null;
  const blocked = card.card.type === "blocked" ? card.card : null;
  const holder = blocked ? screenHolder(state, botId, blocked.screen) : null;
  const where = [blocked?.target ? `On ${blocked.target}` : null, holder ? holderLine(state, holder) : null]
    .filter(Boolean)
    .join(" · ");
  const handled = async () => {
    setError(null);
    const receipt = await client.send({
      type: "card.answer",
      botId,
      itemId,
      answer: { type: "handled", how: "approved-elsewhere", heldMs: 0 },
    });
    if (!receipt.ok) setError(receipt.error);
  };
  return (
    <div className="jwait">
      <Hand className="i s" />
      <div className="grow">
        <b>Waiting on you: {cardAsked(card.card)}</b>
        {where ? <span className="meta">{where}</span> : null}
        <div className="acts">
          {blocked ? (
            <>
              <Bubble type="button" className="btn pri press" onClick={() => takeOver(botId, itemId, blocked.screen)}>
                <Hand className="i s" />
                Take over
              </Bubble>
              <Bubble type="button" className="btn press" onClick={handled}>
                I approved it
              </Bubble>
            </>
          ) : (
            <Bubble type="button" className="btn press" onClick={() => navigate({ name: "bot", botId })}>
              Answer in chat
            </Bubble>
          )}
        </div>
        {error ? <p className="err">{error}</p> : null}
      </div>
    </div>
  );
}

export function JobSheet({ botId, phone, onClose }: { botId: string; phone: boolean; onClose: () => void }) {
  const { state, live } = useChitti();
  const now = useNow(15_000);
  const job = jobOf(state, botId);
  const s = state.bots[botId];
  useEffect(() => {
    client.onChat(botId);
    return () => client.onChat(null);
  }, [botId]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [onClose]);
  if (!job || !s) return null;
  const name = nameOf(state, botId);
  const waiting = Boolean(job.card);
  const doing = waiting
    ? "waiting on you"
    : (activity(
        s,
        Object.values(live).some((l) => l.botId === botId),
      ) ?? "done");
  const lastWork = job.steps.findLastIndex((step) => step.kind !== "you");
  const panel = (
    <div className={phone ? "jsheet" : "jpanel"} role="dialog" aria-label={`${name}'s job`}>
      {phone ? <span className="grab" /> : null}
      <div className="jhead">
        <Avatar bot={s.bot} status={waiting ? "need" : summarize(s).status} size={40} dot={false} />
        <span className="grow">
          <b>{name}</b>
          <span className={waiting ? "need" : undefined}>{doing}</span>
        </span>
        <Bubble type="button" className="btn press" onClick={() => navigate({ name: "bot", botId })}>
          Open chat
        </Bubble>
        {phone ? null : (
          <Bubble type="button" className="btn ico jclose" onClick={onClose} aria-label="Close">
            <X className="i s" />
          </Bubble>
        )}
      </div>
      <div className="jbody">
        {job.task ? (
          <>
            <h4 className="jl">Task</h4>
            <p className="jtask">{job.task}</p>
          </>
        ) : null}
        {job.startedAt !== null ? (
          <span className="meta jstart">
            <Clock className="i" />
            Started {clock(job.startedAt)} · running {minutesLabel(now - job.startedAt)}
          </span>
        ) : null}
        {job.card ? (
          phone ? (
            <>
              <h4 className="jl">Waiting on you</h4>
              <Card
                item={{
                  kind: "card",
                  id: job.card.id,
                  botId,
                  card: job.card.card,
                  at: job.card.postedAt ?? 0,
                  answer: null,
                }}
                working
                compact
              />
            </>
          ) : (
            <WaitingBox botId={botId} itemId={job.card.id} />
          )
        ) : null}
        {job.steps.length ? (
          <>
            <h4 className="jl">Steps</h4>
            <ul className="jsteps">
              {job.steps.map((step, i) => {
                const Icon = STEP_ICON[step.kind];
                return (
                  <li
                    key={`${i}-${step.text}`}
                    className={step.kind === "you" ? "you" : i === lastWork ? "last" : undefined}
                  >
                    <span className="k">
                      <Icon className="i" />
                    </span>
                    <span className="grow">{step.text}</span>
                    {step.at !== null ? <span className="tm">{clock(step.at)}</span> : null}
                  </li>
                );
              })}
            </ul>
          </>
        ) : null}
        {job.asks.length ? (
          <>
            <h4 className="jl">Asked another bot</h4>
            {job.asks.map((ask) => {
              const other = state.bots[ask.to]?.bot;
              return (
                <div key={ask.id} className="jask">
                  {other ? <Avatar bot={other} status="work" size={26} dot={false} /> : null}
                  <span className="grow">
                    <b className="shimmer">Talking to {nameOf(state, ask.to)}</b>
                    <span className="jq">"{ask.task}"</span>
                    <span className="meta">asked {clock(ask.askedAt)}</span>
                  </span>
                </div>
              );
            })}
          </>
        ) : null}
        {s.turn ? (
          <div className="acts">
            <Bubble type="button" className="btn ghost press" onClick={() => client.send({ type: "turn.stop", botId })}>
              <Square className="i s" />
              Stop {name}
            </Bubble>
          </div>
        ) : null}
      </div>
    </div>
  );
  if (!phone) return panel;
  return (
    <>
      <button type="button" className="scrim" aria-label="Close" onClick={onClose} />
      {panel}
    </>
  );
}
