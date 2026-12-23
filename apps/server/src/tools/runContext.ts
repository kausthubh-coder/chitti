import { AsyncLocalStorage } from "node:async_hooks";
import type { RunOrigin } from "@chitti/core/protocol";

export type Caller = { waiting: number };

export const toolRun = new AsyncLocalStorage<{
  botId: string;
  origin: RunOrigin;
  worker?: string;
  caller?: Caller;
}>();

export async function whileWaiting<T>(wait: Promise<T>): Promise<T> {
  const caller = toolRun.getStore()?.caller;
  if (caller) caller.waiting++;
  try {
    return await wait;
  } finally {
    if (caller) caller.waiting--;
  }
}

export function toolOrigin(botId: string): RunOrigin | undefined {
  const run = toolRun.getStore();
  return run?.botId === botId ? run.origin : undefined;
}
