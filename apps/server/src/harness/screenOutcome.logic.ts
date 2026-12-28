import { whyNoBrowser } from "../browser/noBrowser.logic.ts";
import type { ScreenOutcome } from "../usage/ledger.ts";

export type Reply = {
  result?: { content?: { type: string; text?: string }[]; isError?: boolean };
  error?: { message?: string };
};

export function outcomeOf(reply: Reply): { outcome: ScreenOutcome; why?: string } {
  if (!reply.error && !reply.result?.isError) return { outcome: "ok" };
  const text = reply.result?.content?.map((part) => part.text ?? "").join("\n") ?? JSON.stringify(reply.error);
  const why = whyNoBrowser(text);
  if (why) return { outcome: "no-browser", why };
  return { outcome: /timed? ?out|time ?limit/i.test(text) ? "timed-out" : "script-error" };
}
