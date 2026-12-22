import type { ScreenOutcome } from "../usage/ledger.ts";

export type Reply = { result?: { content?: { type: string; text?: string }[]; isError?: boolean }; error?: unknown };

export function outcomeOf(reply: Reply): ScreenOutcome {
  if (!reply.error && !reply.result?.isError) return "ok";
  const text = reply.result?.content?.map((part) => part.text ?? "").join("\n") ?? JSON.stringify(reply.error);
  return /timed? ?out|time ?limit/i.test(text) ? "timed-out" : "script-error";
}
