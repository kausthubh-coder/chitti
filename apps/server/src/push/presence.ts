import type { Notice } from "@chitti/core/protocol";

export const PRESENCE_TTL_MS = 75_000;

export type Presence = ReturnType<typeof createPresence>;

export function createPresence(now: () => number = Date.now) {
  const onChat = new Map<object, { botId: string; at: number }>();
  const listeners = new Set<(notice: Notice, deviceId?: string) => void>();
  return {
    set(client: object, botId: string | null) {
      if (botId) onChat.set(client, { botId, at: now() });
      else onChat.delete(client);
    },
    watching: (botId: string) =>
      [...onChat.values()].some((seen) => seen.botId === botId && now() - seen.at < PRESENCE_TTL_MS),
    notify(notice: Notice, deviceId?: string) {
      for (const listener of listeners) listener(notice, deviceId);
    },
    onNotify(listener: (notice: Notice, deviceId?: string) => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
