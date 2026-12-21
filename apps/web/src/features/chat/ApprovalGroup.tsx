import {
  type ChatApprovalGroup,
  droppedFromGroup,
  groupAccountLabel,
  groupTitle,
  leftGroupReason,
} from "@chitti/core/approvalGroupView.logic";
import type { CardAnswer } from "@chitti/core/protocol";
import { Layers } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { client, useChitti } from "../../lib/store";
import { Bubble } from "../../ui/bubbles";
import { watch } from "../screen/screenStore";
import { ApprovalBody } from "./Cards";
import { useExpired } from "./ReviewScope";

type Outcome = { botId: string; text: string; ids: string[] };

let outcome: Outcome | null = null;
const listeners = new Set<() => void>();
function setOutcome(next: Outcome | null) {
  outcome = next;
  for (const listener of listeners) listener();
}

export function useGroupOutcome(botId: string): Outcome | null {
  const current = useSyncExternalStore(
    (notify) => {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
    () => outcome,
  );
  return current?.botId === botId ? current : null;
}

function outcomeText(answer: "approve" | "decline", done: number, dropped: number): string {
  const did = answer === "approve" ? `You approved ${done}` : `You said no to ${done}`;
  const one = dropped === 1;
  return `${did}. ${dropped} ${one ? "item" : "items"} changed before you tapped, so ${one ? "it" : "they"} still ${one ? "needs" : "need"} your answer.`;
}

export function ApprovalGroupCard({
  group,
  botName,
  onReview,
}: {
  group: ChatApprovalGroup;
  botName: string;
  onReview: () => void;
}) {
  const { state } = useChitti();
  const ids = group.cards.map((card) => card.id);
  const { shown } = group;
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cards = group.cards.filter((card) => shown.includes(card.id));
  const left = shown.filter((id) => !ids.includes(id));
  const newCount = ids.length - cards.length;
  const account = groupAccountLabel(cards);
  const bulk = ids.length > 1 && cards.length > 0;
  const soonest = Math.min(
    ...cards.map(({ card }) => (card.type === "approval" ? (card.execution?.expiresAt ?? Infinity) : Infinity)),
  );
  const expired = useExpired(Number.isFinite(soonest) ? soonest : undefined);

  async function answerOne(id: string, answer: CardAnswer) {
    setBusy(`${id}:${answer.type}`);
    setError(null);
    const receipt = await client.send({ type: "card.answer", botId: group.botId, itemId: id, answer });
    setBusy(null);
    if (!receipt.ok) setError(receipt.error);
  }

  async function answerAll(answer: "approve" | "decline") {
    const itemIds = cards.map((card) => card.id);
    setBusy(answer);
    setError(null);
    const receipt = await client.send({
      type: "card.answerGroup",
      botId: group.botId,
      key: group.key,
      itemIds,
      answer,
    });
    setBusy(null);
    if (!receipt.ok) {
      setError(receipt.error);
      return;
    }
    const dropped = droppedFromGroup(client.getSnapshot().state, itemIds, receipt.commandId);
    setOutcome(
      dropped.length
        ? {
            botId: group.botId,
            ids: dropped,
            text: outcomeText(answer, itemIds.length - dropped.length, dropped.length),
          }
        : null,
    );
  }

  return (
    <div className="msg card group" data-group={group.key}>
      {group.cards
        .filter((c) => !shown.includes(c.id))
        .map((c) => (
          <span className="request-wrap" id={`request-${c.id}`} key={c.id} data-group-pending="true" />
        ))}
      <span className="flag">
        <Layers className="i s" />
        {cards.length ? `${cards.length} waiting for your OK` : "New approvals"}
      </span>
      {cards.length > 1 ? <p className="t">{groupTitle(cards, botName)}</p> : null}
      {account ? <p className="d">From {account}. Each one is shown in full below.</p> : null}
      <ol className="gitems">
        {cards.map((cardState, index) => {
          const card = cardState.card;
          if (card.type !== "approval") return null;
          return (
            <li key={cardState.id} id={`request-${cardState.id}`} className="gitem">
              <div className="gtop">
                <span className="n">{index + 1}</span>
                <p className="gt">{card.title}</p>
              </div>
              <ApprovalBody card={card} onShot={() => watch(group.botId, "tab", cardState.id)} />
              <div className="acts">
                <Bubble
                  type="button"
                  className="btn press"
                  disabled={Boolean(busy) || (card.execution?.expiresAt ?? Infinity) <= Date.now()}
                  onClick={() => answerOne(cardState.id, { type: "approve" })}
                >
                  {busy === `${cardState.id}:approve` ? "Approving…" : card.confirm}
                </Bubble>
                <Bubble
                  type="button"
                  className="btn press"
                  disabled={Boolean(busy)}
                  onClick={() => answerOne(cardState.id, { type: "decline" })}
                >
                  {card.decline}
                </Bubble>
              </div>
            </li>
          );
        })}
        {left.map((id) => {
          const gone = state.cards[id];
          const title = gone?.card.type === "approval" ? gone.card.title : "An approval";
          return (
            <li key={id} className="gitem gone">
              <p className="gt">{title}</p>
              <p className="why">{leftGroupReason(gone)}</p>
            </li>
          );
        })}
      </ol>
      {bulk || newCount ? (
        <div className="acts">
          {bulk ? (
            <>
              <Bubble
                type="button"
                className="btn pri press"
                disabled={Boolean(busy) || expired}
                onClick={() => answerAll("approve")}
              >
                {busy === "approve" ? "Approving…" : `Allow all ${cards.length}`}
              </Bubble>
              <Bubble type="button" className="btn press" disabled={Boolean(busy)} onClick={() => answerAll("decline")}>
                Deny all
              </Bubble>
            </>
          ) : null}
          {newCount ? (
            <Bubble type="button" className="btn press" disabled={Boolean(busy)} onClick={onReview}>
              {newCount} new, review
            </Bubble>
          ) : null}
        </div>
      ) : null}
      {bulk ? (
        <p className="d small">
          Allow all covers only the {cards.length} above. If one changes before you tap, it drops out and waits for you.
        </p>
      ) : null}
      {error ? <p className="err">{error}</p> : null}
    </div>
  );
}
