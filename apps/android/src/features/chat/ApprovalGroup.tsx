import {
  type ChatApprovalGroup,
  droppedFromGroup,
  groupAccountLabel,
  groupTitle,
  leftGroupReason,
} from "@chitti/core/approvalGroupView.logic";
import type { CardAnswer } from "@chitti/core/protocol";
import { Layers } from "lucide-react-native";
import { useState, useSyncExternalStore } from "react";
import { View } from "react-native";
import { feel } from "../../lib/haptics";
import { getClient, useChitti } from "../../lib/store";
import { CardSurface, FONTS, useBubbles, useTheme } from "../../lib/theme";
import { Button, T, useMessageBody } from "../../ui/kit";
import { ApprovalBody } from "./Cards";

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

type Props = { group: ChatApprovalGroup; botName: string; onReview: () => void };

export function ApprovalGroupCard(props: Props) {
  return (
    <CardSurface value={useBubbles()}>
      <GroupBody {...props} />
    </CardSurface>
  );
}

function GroupBody({ group, botName, onReview }: Props) {
  const { c } = useTheme();
  const body = useMessageBody(false);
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

  async function answerOne(id: string, answer: CardAnswer) {
    feel.commit();
    setBusy(`${id}:${answer.type}`);
    setError(null);
    const receipt = await getClient().send({ type: "card.answer", botId: group.botId, itemId: id, answer });
    setBusy(null);
    if (!receipt.ok) setError(receipt.error);
    else feel.success();
  }

  async function answerAll(answer: "approve" | "decline") {
    feel.commit();
    const itemIds = cards.map((card) => card.id);
    setBusy(answer);
    setError(null);
    const client = getClient();
    const receipt = await client.send({
      type: "card.answerGroup",
      botId: group.botId,
      key: group.key,
      itemIds,
      answer,
      via: "android",
    });
    setBusy(null);
    if (!receipt.ok) {
      setError(receipt.error);
      return;
    }
    feel.success();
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

  const divider = { borderTopWidth: 1, borderTopColor: c.line, paddingTop: 14 };
  return (
    <View style={{ alignSelf: "flex-start", width: "94%", padding: 14, gap: 12, borderRadius: 22, ...body }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Layers size={15} color={c.need} strokeWidth={1.75} />
        <T v="cap" color={c.need}>
          {cards.length ? `${cards.length} waiting for your OK` : "New approvals"}
        </T>
      </View>
      {cards.length > 1 ? <T v="sub">{groupTitle(cards, botName)}</T> : null}
      {account ? <T color={c.ink2}>From {account}. Each one is shown in full below.</T> : null}
      {cards.map((cardState, index) => {
        const card = cardState.card;
        if (card.type !== "approval") return null;
        return (
          <View key={cardState.id} style={[{ gap: 10 }, index > 0 ? divider : null]}>
            <ApprovalBody card={card} number={index + 1} />
            <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
              <Button
                title={busy === `${cardState.id}:approve` ? "Approving…" : card.confirm}
                disabled={Boolean(busy)}
                onPress={() => answerOne(cardState.id, { type: "approve" })}
              />
              <Button
                title={card.decline}
                disabled={Boolean(busy)}
                onPress={() => answerOne(cardState.id, { type: "decline" })}
              />
            </View>
          </View>
        );
      })}
      {left.map((id) => {
        const gone = state.cards[id];
        const title = gone?.card.type === "approval" ? gone.card.title : "An approval";
        return (
          <View key={id} style={[{ gap: 2 }, divider]}>
            <T color={c.ink3} style={{ fontFamily: FONTS.medium, textDecorationLine: "line-through" }}>
              {title}
            </T>
            <T v="meta" color={c.ink3}>
              {leftGroupReason(gone)}
            </T>
          </View>
        );
      })}
      {bulk || newCount ? (
        <View style={[{ flexDirection: "row", gap: 8, flexWrap: "wrap" }, divider]}>
          {bulk ? (
            <>
              <Button
                primary
                title={busy === "approve" ? "Approving…" : `Allow all ${cards.length}`}
                disabled={Boolean(busy)}
                onPress={() => answerAll("approve")}
              />
              <Button title="Deny all" disabled={Boolean(busy)} onPress={() => answerAll("decline")} />
            </>
          ) : null}
          {newCount ? <Button title={`${newCount} new, review`} disabled={Boolean(busy)} onPress={onReview} /> : null}
        </View>
      ) : null}
      {bulk ? (
        <T v="meta" color={c.ink3}>
          Allow all covers only the {cards.length} above. If one changes before you tap, it drops out and waits for you.
        </T>
      ) : null}
      {error ? (
        <T v="meta" color={c.need}>
          {error}
        </T>
      ) : null}
    </View>
  );
}
