import { nameOf } from "@chitti/core/bots.logic";
import { cardAsked } from "@chitti/core/chat.logic";
import type { ChatItemOf, Step } from "@chitti/core/protocol";
import { summarize } from "@chitti/core/state.logic";
import { clock, holderLine, jobOf, jobStatus, minutesLabel, screenHolder } from "@chitti/core/today.logic";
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
import { useEffect } from "react";
import { navigate } from "../../lib/router";
import { client, useChitti, useNow } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { Bubble } from "../../ui/bubbles";
import { Card, TakeOverActions } from "../chat/Cards";

const STEP_ICON: Record<Step["kind"], LucideIcon> = {
  command: SquareTerminal,
  tool: Wrench,
  search: Search,
  edit: FileText,
  browse: Globe,
  think: Brain,
  you: Hand,
};

function WaitingBox({ item }: { item: ChatItemOf<"card"> }) {
  const { state } = useChitti();
  const blocked = item.card.type === "blocked" ? item.card : null;
  const holder = blocked ? screenHolder(state, item.botId, blocked.screen) : null;
  const where = [blocked?.target ? `On ${blocked.target}` : null, holder ? holderLine(state, holder) : null]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="jwait">
      <Hand className="i s" />
      <div className="grow">
        <b>Waiting on you: {cardAsked(item.card)}</b>
        {where ? <span className="meta">{where}</span> : null}
        {blocked ? (
          <TakeOverActions item={item} card={blocked} />
        ) : (
          <div className="acts">
            <Bubble type="button" className="btn press" onClick={() => navigate({ name: "bot", botId: item.botId })}>
              Answer in chat
            </Bubble>
          </div>
        )}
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
  const doing = jobStatus(
    s,
    waiting,
    Object.values(live).some((l) => l.botId === botId),
  );
  const item: ChatItemOf<"card"> | null = job.card
    ? { kind: "card", id: job.card.id, botId, card: job.card.card, at: job.card.postedAt ?? 0, answer: null }
    : null;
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
        {item ? (
          phone ? (
            <>
              <h4 className="jl">Waiting on you</h4>
              <Card item={item} working />
            </>
          ) : (
            <WaitingBox item={item} />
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
