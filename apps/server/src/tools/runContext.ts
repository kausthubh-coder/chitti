import { AsyncLocalStorage } from "node:async_hooks";
import type { RunOrigin } from "@chitti/core/protocol";

export const toolRun = new AsyncLocalStorage<{ botId: string; origin: RunOrigin; worker?: string }>();

export function toolOrigin(botId: string): RunOrigin | undefined {
  const run = toolRun.getStore();
  return run?.botId === botId ? run.origin : undefined;
}
