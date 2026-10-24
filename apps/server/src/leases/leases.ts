import type { EventLog } from "../events/eventLog.ts";
import { canHold, heldBy, nextEpoch } from "./leases.logic.ts";

export type Leases = ReturnType<typeof createLeases>;

export function createLeases(log: EventLog) {
  const waiters = new Map<string, Set<() => void>>();

  log.subscribe((event) => {
    if (event.type !== "lease.changed" || event.holder !== null) return;
    const wake = waiters.get(event.resource);
    waiters.delete(event.resource);
    for (const w of wake ?? []) w();
  });

  function release(resource: string, holder: string) {
    const current = log.state().leases[resource];
    if (current?.holder !== holder) return;
    log.append({ type: "lease.changed", resource, holder: null, epoch: current.epoch });
  }

  return {
    acquire(resource: string, holder: string) {
      const table = log.state().leases;
      const grant = canHold(table, resource, holder);
      if (grant.ok && table[resource]?.holder !== holder)
        log.append({ type: "lease.changed", resource, holder, epoch: nextEpoch(table, resource) });
      return grant;
    },
    release,
    releaseAll(holder: string) {
      for (const resource of heldBy(log.state().leases, holder)) release(resource, holder);
    },
    whenFree(resource: string, wake: () => void) {
      const set = waiters.get(resource) ?? new Set();
      set.add(wake);
      waiters.set(resource, set);
    },
  };
}
