import { attentionOf, cardHasAlert } from "./attention.logic.ts";
import { nameOf } from "./bots.logic.ts";
import {
  activityData,
  activityFor,
  alertData,
  alertFor,
  type FinishedTurn,
  messageData,
  missedCallFor,
} from "./notify.logic.ts";
import type { AppState, ChittiEvent, Notice, NoticesMessage } from "./protocol.ts";

type Watching = (botId: string) => boolean;

const liveData = (state: AppState) => activityData(activityFor(state));

export const muted = (state: AppState, notice: Pick<Notice, "op" | "kind">) =>
  state.notificationsOff === true && notice.op !== "close" && (notice.kind === "alert" || notice.kind === "message");

export function latestNotices(state: AppState, ledgerId: string): NoticesMessage {
  return {
    type: "notices",
    ledgerId,
    asOf: state.seq,
    latest: [
      ...attentionOf(state).map(
        ({ key, botId, card }): Notice => ({
          key,
          seq: state.seq,
          op: "show",
          kind: "alert",
          loud: false,
          data: alertData(alertFor(state, botId, card)!, card.card),
        }),
      ),
      { key: "live", seq: state.seq, op: "update", kind: "live", loud: false, data: liveData(state) } satisfies Notice,
    ].filter((notice) => !muted(state, notice)),
  };
}

export function durableNotices(event: ChittiEvent, state: AppState, watching: Watching): Notice[] {
  const closed =
    event.type === "card.closed" || event.type === "card.answered"
      ? [{ botId: event.botId, id: event.itemId }]
      : event.type === "item.added" && event.item.kind === "card"
        ? (event.item.supersedes ?? []).map((id) => ({ botId: event.item.botId, id }))
        : [];
  const result: Notice[] = closed.flatMap(({ botId, id }) => {
    const card = state.cards[id];
    if (card && (!cardHasAlert(card.card) || card.closedSeq !== event.seq)) return [];
    return [
      {
        key: `card:${id}`,
        seq: event.seq,
        op: "close",
        kind: "alert",
        loud: false,
        data: { chitti_kind: "alert-closed", updated_at: String(event.at), bot_id: botId, item_id: id },
      },
    ];
  });
  if (
    (event.type === "routine.run.ended" ||
      ((event.type === "turn.ended" || event.type === "work.ended") && event.failure)) &&
    event.status === "failed" &&
    state.bots[event.botId]
  ) {
    const routine = event.type === "routine.run.ended";
    const id = routine ? event.id : event.type === "turn.ended" ? `turn:${event.turnId}` : `work:${event.workId}`;
    const name = nameOf(state, event.botId);
    const chat = `/b/${encodeURIComponent(event.botId)}`;
    result.push({
      key: `routine:${id}`,
      seq: event.seq,
      op: "show",
      kind: "alert",
      loud: !event.failure?.quiet && !watching(event.botId),
      data: {
        chitti_kind: "routine-failed",
        updated_at: String(event.at),
        bot_id: event.botId,
        bot_name: name,
        item_id: id,
        title: `${name}'s ${routine ? "routine" : "run"} failed`,
        body: "Tap to see what happened.",
        path: event.failure ? `${chat}?item=${encodeURIComponent(event.failure.itemId)}` : chat,
      },
    });
  }
  return result.filter((notice) => !muted(state, notice));
}

export function reminderNotice(state: AppState, itemId: string, watching: Watching, now: number): Notice | null {
  const card = state.cards[itemId];
  if (card?.status !== "open" || state.notificationsOff) return null;
  const alert = alertFor(state, card.botId, card);
  if (!alert) return null;
  const data = alertData(alert, card.card);
  if (data.urgent !== "true" && watching(card.botId)) return null;
  return {
    key: `reminder:${itemId}`,
    seq: card.postedSeq,
    op: "show",
    kind: "alert",
    loud: true,
    data: { ...data, updated_at: String(now) },
  };
}

export function notices(
  prev: AppState,
  next: AppState,
  event: ChittiEvent,
  watching: Watching,
  finished: (FinishedTurn & { seq: number }) | null,
): Notice[] {
  const result = durableNotices(event, next, watching);
  const stamp = { updated_at: String(event.at) };
  if (prev.bots !== next.bots || prev.cards !== next.cards) {
    const before = new Map(attentionOf(prev).map((entry) => [entry.key, entry]));
    const after = attentionOf(next);
    for (const entry of after) {
      const old = before.get(entry.key);
      if (old && prev.bots[entry.botId]?.bot === next.bots[entry.botId]?.bot && old.card.card === entry.card.card)
        continue;
      const data = alertData(alertFor(next, entry.botId, entry.card)!, entry.card.card);
      if (
        old &&
        JSON.stringify(alertData(alertFor(prev, old.botId, old.card)!, old.card.card)) === JSON.stringify(data)
      )
        continue;
      result.push({
        key: entry.key,
        seq: event.seq,
        op: old ? "update" : "show",
        kind: "alert",
        loud: !old,
        data: { ...data, ...stamp },
      });
    }
    if (event.type === "bot.deleted") {
      for (const { key, botId, card } of before.values()) {
        if (botId === event.botId)
          result.push({
            key,
            seq: event.seq,
            op: "close",
            kind: "alert",
            loud: false,
            data: { chitti_kind: "alert-closed", bot_id: botId, item_id: card.id, ...stamp },
          });
      }
    }
    const live = liveData(next);
    if (JSON.stringify(liveData(prev)) !== JSON.stringify(live))
      result.push({
        key: "live",
        seq: event.seq,
        op: "update",
        kind: "live",
        loud: false,
        data: { ...live, ...stamp },
      });
  }
  if (finished && next.bots[finished.botId]?.bot.tellsWhenDone !== false)
    result.push({
      key: `message:${finished.botId}`,
      seq: finished.seq,
      op: "show",
      kind: "message",
      loud: true,
      data: { ...messageData(next, finished, finished.seq), ...stamp },
    });
  if (event.type === "call.started" && event.from === "bot") {
    const bot = next.bots[event.botId]?.bot;
    result.push({
      key: `call:${event.callId}`,
      seq: event.seq,
      op: "show",
      kind: "call",
      loud: true,
      data: {
        chitti_kind: "call",
        call_id: event.callId,
        bot_id: event.botId,
        bot_color: bot?.color ?? "blue",
        bot_blob: String(bot?.blob ?? 0),
        title: event.botId,
        body: event.reason ?? "Calling you",
        path: `/b/${event.botId}`,
        ...stamp,
      },
    });
  }
  if (event.type === "call.answered" || event.type === "call.ended")
    result.push({
      key: `call:${event.callId}`,
      seq: event.seq,
      op: "close",
      kind: "call",
      loud: false,
      data: {
        chitti_kind: event.type === "call.answered" ? "call-answered" : "call-ended",
        call_id: event.callId,
        bot_id: event.botId,
        ...stamp,
        ...(event.type === "call.ended"
          ? { status: event.status, ...missedCallFor(next, event.botId, event.callId) }
          : {}),
      },
    });
  return result.filter((notice) => !muted(next, notice));
}
