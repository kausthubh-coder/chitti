import { type ApprovalCard, type CardState, CHAT_ORIGIN } from "@chitti/core/protocol";
import { threadIdOf } from "../cto/cto.logic.ts";
import type { EventLog, WaitingCall } from "../events/eventLog.ts";
import type { ToolGateway } from "../tools/gateway.ts";
import { answerForModel, hisEmail } from "./answers.logic.ts";
import type { Cards } from "./cards.ts";
import { approvalResult, bindingOf } from "./execution.ts";
import { answerTo, assignmentLabel, closeCard } from "./ledger.ts";

export function approvedCalls(deps: {
  log: EventLog;
  cards: Cards;
  gateway: Pick<ToolGateway, "runApproved">;
  newId: () => string;
  pickUp: (botId: string) => void;
  toThread: (threadId: string, text: string) => Promise<void>;
  begin: (botId: string, tool: string) => (() => void) | null;
  report?: (line: string) => void;
}) {
  const { log } = deps;
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const running = new Map<string, Promise<void>>();
  const closing = new AbortController();

  function tell(card: CardState, call: WaitingCall, text: string) {
    if (call.caller !== card.botId) {
      log.dropCall(card.id);
      const threadId = threadIdOf(call.caller);
      if (threadId)
        deps
          .toThread(threadId, `[Chitti] ${text}`)
          .catch((error) => deps.report?.(`couldn't tell thread ${threadId} about its request: ${error}`));
      return;
    }
    const bot = log.state().bots[card.botId];
    if (!bot) return log.dropCall(card.id);
    const message = {
      text: assignmentLabel(card.waiter) + text,
      itemId: null,
      images: [],
      ...answerTo(card),
    };
    log.append({ type: "queue.changed", botId: card.botId, queue: [...(bot.queue ?? []), message] });
    log.dropCall(card.id);
    deps.pickUp(card.botId);
  }

  async function run(card: CardState, call: WaitingCall) {
    const { id, botId } = card;
    const { title, origin = CHAT_ORIGIN } = card.card as ApprovalCard;
    const changed = hisEmail(card.close?.answer) || " ";
    const ended = deps.begin(botId, call.tool);
    if (!ended) return;
    await Promise.resolve();
    const stopped = deps.cards.approvalSignal(botId);
    const signal = AbortSignal.any([stopped, closing.signal]);
    try {
      const receipt = log.approvalRun(id);
      let result = receipt ? approvalResult(receipt) : "";
      if (!receipt) {
        const worker = card.waiter.kind === "message" ? card.waiter.worker : undefined;
        result = await deps.gateway.runApproved(call, { botId: call.caller, origin, signal, approval: id }, worker);
        log.finishApproval(id, result, null);
        if (closing.signal.aborted) return;
      }
      if (stopped.aborted || call.quiet || call.caller !== botId) log.dropCall(id);
      else tell(card, call, `Kausthubh allowed "${title}".${changed}Result: ${result}`);
    } catch (error) {
      if (closing.signal.aborted) return;
      const reason = error instanceof Error ? error.message : String(error);
      log.finishApproval(id, null, reason);
      if (stopped.aborted) log.dropCall(id);
      else tell(card, call, `Kausthubh allowed "${title}".${changed}Problem: ${reason}`);
    } finally {
      ended();
    }
  }

  function settle({ itemId, call }: { itemId: string; call: WaitingCall }) {
    const card = log.state().cards[itemId];
    clearTimeout(timers.get(itemId));
    timers.delete(itemId);
    if (closing.signal.aborted || running.has(itemId)) return;
    if (!card) return log.dropCall(itemId);
    if (card.status === "open") {
      const left = (bindingOf(card.card)?.expiresAt ?? 0) - Date.now();
      const expire = () => closeCard(log, itemId, { status: "expired", why: "timeout", by: "chitti", via: "chitti" });
      if (left <= 0) return void expire();
      const timer = setTimeout(expire, left);
      timer.unref();
      timers.set(itemId, timer);
      return;
    }
    const answer = card.status === "answered" ? card.close?.answer : undefined;
    if (answer?.type === "approve") {
      const done = run(card, call).finally(() => running.delete(itemId));
      running.set(itemId, done);
      return;
    }
    if (call.use)
      log.append({
        type: "tool.used",
        use: { ...call.use, id: deps.newId(), at: Date.now(), botId: card.botId, outcome: "declined" },
      });
    if (answer && !call.quiet) tell(card, call, answerForModel(card.card, answer));
    else if (card.close?.why === "cut-off")
      tell(card, call, "Your approval card closed because what it asked about changed. Nothing was done.");
    else if (call.caller !== card.botId) tell(card, call, "He didn't allow this request, so nothing was sent.");
    else log.dropCall(itemId);
  }

  const settleAll = () => log.waitingCalls().forEach(settle);
  const settleOne = (id: string) =>
    log
      .waitingCalls()
      .filter(({ itemId }) => itemId === id)
      .forEach(settle);

  const unsubscribe = log.subscribe((event) => {
    if (event.type === "bot.deleted") settleAll();
    else if (event.type === "card.closed") settleOne(event.itemId);
    else if (event.type === "item.added" && event.item.kind === "card")
      for (const id of [event.item.id, ...(event.item.supersedes ?? [])]) settleOne(id);
  });

  return {
    start: settleAll,
    async close() {
      closing.abort();
      unsubscribe();
      for (const timer of timers.values()) clearTimeout(timer);
      await Promise.race([Promise.allSettled(running.values()), Bun.sleep(2_000)]);
    },
  };
}
