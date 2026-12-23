import type { Cdp } from "./cdp.ts";
import { followFrames } from "./loginFields.ts";

export type ShownKey = { ref: string; value: string; label: string };

type Context = {
  id: number;
  sessionId: string | undefined;
  origin: string;
  auxData?: { type?: string };
};

export async function keysShown(cdp: Cdp, hosts: readonly string[], signal: AbortSignal): Promise<ShownKey[]> {
  const documentsOf = await followFrames(cdp, signal);
  const contexts: Context[] = [];
  cdp.on("Runtime.executionContextCreated", ({ context }, sessionId) =>
    contexts.push({ ...(context as Omit<Context, "sessionId">), sessionId }),
  );
  for (const { sessionId } of await documentsOf()) await cdp.send("Runtime.enable", {}, sessionId, signal);
  const shown = new Map<string, ShownKey>();
  for (const { id, sessionId, origin, auxData } of contexts) {
    if (auxData?.type !== "isolated" || !origin.startsWith("chrome-extension://")) continue;
    const { result } = await cdp.send<{ result: { value?: (ShownKey & { host: string })[] } }>(
      "Runtime.evaluate",
      { contextId: id, expression: "globalThis.chittiKeysShown?.()", returnByValue: true },
      sessionId,
      signal,
    );
    for (const { host, ...key } of result.value ?? []) if (hosts.includes(host)) shown.set(key.value, key);
  }
  return [...shown.values()];
}
