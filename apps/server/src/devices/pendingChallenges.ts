const PER_IP = 8;

export function pendingChallenges<T extends { expiresAt: number }>() {
  const byId = new Map<string, { ip: string; challenge: T; timer: ReturnType<typeof setTimeout> }>();
  const byIp = new Map<string, Set<string>>();

  function remove(id: string) {
    const entry = byId.get(id);
    if (!entry) return;
    byId.delete(id);
    clearTimeout(entry.timer);
    const ids = byIp.get(entry.ip);
    if (ids?.delete(id) && !ids.size) byIp.delete(entry.ip);
  }

  return {
    add(id: string, ip: string, challenge: T) {
      const now = Date.now();
      for (const prior of byIp.get(ip) ?? []) if (byId.get(prior)!.challenge.expiresAt <= now) remove(prior);
      const ids = byIp.get(ip) ?? new Set<string>();
      if (ids.size >= PER_IP) return false;
      ids.add(id);
      byIp.set(ip, ids);
      const timer = setTimeout(() => remove(id), Math.max(0, challenge.expiresAt - now));
      timer.unref();
      byId.set(id, { ip, challenge, timer });
      return true;
    },
    get: (id: string) => byId.get(id)?.challenge,
    delete: remove,
  };
}
