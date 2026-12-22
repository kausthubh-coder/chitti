import { subscriptionsOf } from "@chitti/core/subscriptions.logic";
import type { EventLog } from "../events/eventLog.ts";
import type { Harness } from "../harness/harness.ts";

const QUICK_MS = 25_000;
const MAX_TEXT = 24_000;

export type AskQuick = (instructions: string, question: unknown, signal: AbortSignal) => Promise<unknown>;

export function createQuick(log: EventLog, harnesses: Readonly<Record<string, Harness>>): AskQuick {
  return async (instructions, question, signal) => {
    const text = JSON.stringify(question);
    if (text.length > MAX_TEXT) return null;
    const limit = AbortSignal.any([signal, AbortSignal.timeout(QUICK_MS)]);
    for (const { id } of subscriptionsOf(log.state())) {
      if (limit.aborted) return null;
      const reply = await harnesses[id]?.quick?.({ instructions, text, signal: limit }).catch(() => null);
      if (reply) return parsed(reply);
    }
    return null;
  };
}

function parsed(reply: string): unknown {
  try {
    return JSON.parse(reply.replace(/^\s*```(?:json)?|```\s*$/g, ""));
  } catch {
    return null;
  }
}
