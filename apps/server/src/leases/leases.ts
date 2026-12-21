import { APPS, browserResource, DEFAULT_SCREEN_ACCESS, HUMAN } from "@chitti/core/protocol";
import type { EventLog } from "../events/eventLog.ts";
import { canHold, heldBy, nextEpoch } from "./leases.logic.ts";

export type Leases = ReturnType<typeof createLeases>;

export type Permit = { check: () => void; signal: AbortSignal; close: () => void };

export class ScreenUnavailable extends Error {
  constructor(holder?: string) {
    super(
      holder
        ? `${holder === HUMAN ? "Kausthubh" : holder.startsWith("meeting:") ? "Meeting notes" : holder} has the screen.`
        : "The screen lease ended.",
    );
  }
}

export function createLeases(log: EventLog) {
  let macCall: Promise<void> | null = null;
  const scopes = new Map<string, { holder: string; count: number; owned: boolean }>();

  log.subscribe((event) => {
    if (event.type === "bot.updated" && event.patch.screenAccess) {
      if (!event.patch.screenAccess.mac) release(APPS, event.botId);
      if (!event.patch.screenAccess.browser) release(browserResource(event.botId), event.botId);
    }
  });

  function release(resource: string, holder: string) {
    const current = log.state().leases[resource];
    if (current?.holder !== holder) return;
    log.append({ type: "lease.changed", resource, holder: null, epoch: current.epoch });
  }

  function acquire(resource: string, holder: string) {
    const table = log.state().leases;
    const grant = canHold(table, resource, holder);
    if (grant.ok && table[resource]?.holder !== holder)
      log.append({ type: "lease.changed", resource, holder, epoch: nextEpoch(table, resource) });
    return grant;
  }

  function checkAccess(resource: string, botId: string) {
    const bot = log.state().bots[botId];
    if (!bot || bot.bot.paused || bot.turn?.stopped) throw new Error("This bot is stopped.");
    const access = bot.bot.screenAccess ?? DEFAULT_SCREEN_ACCESS;
    if (resource === APPS && !access.mac) throw new Error("Mac apps are off for this bot.");
    if (resource === browserResource(botId) && !access.browser)
      throw new Error("Chrome is off for this bot. Do not use another browser or the Mac to work around it.");
  }

  function freed(resource: string, signal: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
      const done = (settle: () => void) => {
        unsubscribe();
        signal.removeEventListener("abort", abort);
        settle();
      };
      const abort = () => done(() => reject(signal.reason));
      const unsubscribe = log.subscribe((event) => {
        if (event.type === "lease.changed" && event.resource === resource && event.holder === null) done(resolve);
      });
      signal.addEventListener("abort", abort, { once: true });
    });
  }

  function checkScreen(resource: string, holder: string) {
    if (!holder.startsWith("meeting:")) checkAccess(resource, holder);
    const table = log.state().leases;
    const grant = canHold(table, resource, holder);
    if (!grant.ok) throw new ScreenUnavailable(grant.heldBy);
    if (table[resource]?.holder !== holder) throw new ScreenUnavailable();
  }

  return {
    acquire,
    checkAccess,
    checkScreen,
    async waitForScreen(resource: string, botId: string, signal: AbortSignal): Promise<Permit> {
      for (;;) {
        signal.throwIfAborted();
        checkAccess(resource, botId);
        const grant = canHold(log.state().leases, resource, botId);
        if (!grant.ok) {
          if (grant.heldBy.startsWith("meeting:")) throw new ScreenUnavailable(grant.heldBy);
          await freed(grant.blocker, signal);
        } else if (resource === APPS && macCall) await macCall;
        else break;
      }
      const permit = this.holdScreen(resource, botId, signal);
      if (resource !== APPS) return permit;
      const call = Promise.withResolvers<void>();
      macCall = call.promise;
      return {
        ...permit,
        close() {
          permit.close();
          if (macCall === call.promise) macCall = null;
          call.resolve();
        },
      };
    },
    holdScreen(resource: string, botId: string, signal: AbortSignal): Permit {
      signal.throwIfAborted();
      const state = log.state();
      checkAccess(resource, botId);
      const grant = acquire(resource, botId);
      if (!grant.ok) throw new ScreenUnavailable(grant.heldBy);
      const controller = new AbortController();
      const guarded = AbortSignal.any([signal, controller.signal]);
      const current = scopes.get(resource);
      const scope =
        current?.holder === botId
          ? current
          : {
              holder: botId,
              count: 0,
              owned: !state.leases[resource],
            };
      scopes.set(resource, scope);
      scope.count++;
      const check = () => {
        guarded.throwIfAborted();
        checkScreen(resource, botId);
      };
      const unsubscribe = log.subscribe((event) => {
        if (event.type === "turn.stopped" && event.botId === botId) {
          controller.abort(new Error("This bot is stopped."));
          return;
        }
        if (event.type !== "lease.changed" && !(event.type === "bot.updated" && event.botId === botId)) return;
        try {
          checkScreen(resource, botId);
        } catch (error) {
          controller.abort(error);
        }
      });
      let closed = false;
      return {
        check,
        signal: guarded,
        close() {
          if (closed) return;
          closed = true;
          unsubscribe();
          if (--scope.count || scopes.get(resource) !== scope) return;
          scopes.delete(resource);
          if (scope.owned && (resource !== APPS || !log.state().bots[botId]?.turn)) release(resource, botId);
        },
      };
    },
    release,
    releaseAll(holder: string) {
      for (const resource of heldBy(log.state().leases, holder)) release(resource, holder);
    },
  };
}
