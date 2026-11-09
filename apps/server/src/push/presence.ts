export const PRESENCE_TTL_MS = 75_000;

export type Presence = ReturnType<typeof createPresence>;

export function createPresence(now: () => number = Date.now) {
  const onChat = new Map<object, { botId: string; at: number }>();
  const listeners = new Set<(data: Record<string, string>) => void>();
  return {
    set(client: object, botId: string | null) {
      if (botId) onChat.set(client, { botId, at: now() });
      else onChat.delete(client);
    },
    watching: (botId: string) =>
      [...onChat.values()].some((seen) => seen.botId === botId && now() - seen.at < PRESENCE_TTL_MS),
    notify(data: Record<string, string>) {
      for (const listener of listeners) listener(data);
    },
    onNotify(listener: (data: Record<string, string>) => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
