import { DESKTOP, HUMAN, type Lease } from "@chitti/core/protocol";
import type { EventLog } from "../events/eventLog.ts";

export function createMacViewers(deps: {
  log: EventLog;
  giveBack: (heldMs: number, lease: Lease) => void;
  graceMs: number;
}) {
  let viewers = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function awaitViewer() {
    clearTimeout(timer);
    const lease = deps.log.state().leases[DESKTOP];
    if (viewers || lease?.holder !== HUMAN) return;
    timer = setTimeout(() => {
      if (deps.log.state().leases[DESKTOP] === lease) deps.giveBack(Date.now() - lease.since, lease);
    }, deps.graceMs);
    timer.unref();
  }

  const unsubscribe = deps.log.subscribe((event) => {
    if (event.type === "lease.changed" && event.resource === DESKTOP) awaitViewer();
  });
  awaitViewer();

  return {
    watch() {
      viewers++;
      clearTimeout(timer);
      return () => {
        viewers--;
        awaitViewer();
      };
    },
    close() {
      clearTimeout(timer);
      unsubscribe();
    },
  };
}
