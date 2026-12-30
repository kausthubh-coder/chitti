import type { CardState } from "@chitti/core/protocol";
import type { z } from "zod";
import type { EventLog } from "../events/eventLog.ts";
import { createToolGateway, type Tool, type ToolResult } from "../tools/gateway.ts";
import { approvedCalls } from "./approvedCalls.ts";
import { APPROVAL_SHOWN, type Cards } from "./cards.ts";

export async function hisAnswer(
  log: EventLog,
  reply: string,
  asked: (card: CardState) => boolean = () => true,
): Promise<{ text: string; isError: boolean }> {
  if (reply !== APPROVAL_SHOWN) return { text: reply, isError: false };
  const { id, botId } = Object.values(log.state().cards).findLast(
    (card) => card.waiter.kind === "message" && card.waiter.runs && asked(card),
  )!;
  const deadline = performance.now() + 5_000;
  while (log.waitingCalls().some(({ itemId }) => itemId === id)) {
    if (performance.now() > deadline) throw new Error("The approval card was never settled");
    await Bun.sleep(1);
  }
  const told =
    log
      .botEvents(botId, ["queue.changed"])
      .flatMap((event) => (event.type === "queue.changed" ? event.queue : []))
      .find(({ answerId }) => answerId === `card:${id}`)?.text ?? "";
  const [, kind, text] = /^Kausthubh allowed ".*?"\. (Result|Problem): (.*)$/s.exec(told) ?? [];
  return { text: text ?? told, isError: kind === "Problem" };
}

export function runsApprovedCalls(log: EventLog, cards: Cards, tools: Tool<z.ZodType, ToolResult>[]) {
  const gateway = createToolGateway("http://127.0.0.1:1", tools);
  const threads: { threadId: string; text: string }[] = [];
  const approved = approvedCalls({
    log,
    cards,
    gateway,
    newId: () => crypto.randomUUID(),
    pickUp: () => {},
    begin: () => () => {},
    toThread: async (threadId, text) => void threads.push({ threadId, text }),
  });
  approved.start();
  return { gateway, threads, close: approved.close };
}
