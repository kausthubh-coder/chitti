export type Presence = ReturnType<typeof createPresence>;

export function createPresence() {
  const onChat = new Map<object, string>();
  const listeners = new Set<(data: Record<string, string>) => void>();
  return {
    set(client: object, botId: string | null) {
      if (botId) onChat.set(client, botId);
      else onChat.delete(client);
    },
    watching: (botId: string) => [...onChat.values()].includes(botId),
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
