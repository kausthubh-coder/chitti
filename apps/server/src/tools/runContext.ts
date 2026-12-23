import { AsyncLocalStorage } from "node:async_hooks";
import type { RunOrigin } from "@chitti/core/protocol";

export type Caller = { ending: ReturnType<typeof Promise.withResolvers<string>>; reason: string | null };

export const MESSAGE_CAME =
  "A new message came in while this call was waiting, so the wait ended here. The message is right after this result: read it and act on it first. If you still need what this call was waiting for, make the same call again. A card you showed with need_you is still open in his chat.";

export const newCaller = (): Caller => ({ ending: Promise.withResolvers(), reason: null });

export function endWaits(caller: Caller, reason: string | null) {
  if (caller.reason === reason) return;
  if (caller.reason) caller.ending = Promise.withResolvers();
  caller.reason = reason;
  if (reason) caller.ending.resolve(reason);
}

export const toolRun = new AsyncLocalStorage<{
  botId: string;
  origin: RunOrigin;
  worker?: string;
  caller?: Caller;
}>();

export async function whileWaiting<T>(wait: Promise<T>, onEnd: () => void = () => {}): Promise<T> {
  const caller = toolRun.getStore()?.caller;
  if (!caller) return wait;
  const first = await Promise.race([
    wait.then((value) => ({ value })),
    caller.ending.promise.then((reason) => ({ reason })),
  ]);
  if ("value" in first) return first.value;
  wait.catch(() => {});
  onEnd();
  throw new Error(first.reason);
}

export function toolOrigin(botId: string): RunOrigin | undefined {
  const run = toolRun.getStore();
  return run?.botId === botId ? run.origin : undefined;
}
