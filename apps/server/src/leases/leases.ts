import { APPS, browserResource, DEFAULT_SCREEN_ACCESS, DESKTOP, HUMAN } from "@chitti/core/protocol";
import type { EventLog } from "../events/eventLog.ts";
import { canHold, heldBy, nextEpoch } from "./leases.logic.ts";

export type Leases = ReturnType<typeof createLeases>;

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
  const waiters = new Map<string, Set<() => void>>();
  const screenActions = new Map<string, Set<() => void>>();
  const scopes = new Map<string, { holder: string; count: number; owned: boolean }>();

  log.subscribe((event) => {
    if (event.type === "bot.updated" && event.patch.screenAccess) {
      if (!event.patch.screenAccess.mac) release(APPS, event.botId);
      if (!event.patch.screenAccess.browser) release(browserResource(event.botId), event.botId);
    }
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
    holdBrowser(botId: string, signal: AbortSignal) {
      return this.holdAction(browserResource(botId), botId, signal);
    },
    async holdAction(resource: string, botId: string, signal: AbortSignal) {
      const permit = this.holdScreen(resource, botId, signal);
      const queue = screenActions.get(resource) ?? new Set<() => void>();
      screenActions.set(resource, queue);
      const next = Promise.withResolvers<void>();
      const ready = queue.size === 0;
      queue.add(next.resolve);
      const close = () => {
        const first = queue.values().next().value === next.resolve;
        if (!queue.delete(next.resolve)) return;
        permit.close();
        if (!queue.size) screenActions.delete(resource);
        else if (first) queue.values().next().value?.();
      };
      if (!ready) {
        const abort = () => next.reject(permit.signal.reason);
        permit.signal.addEventListener("abort", abort, { once: true });
        const timer = setTimeout(
          () =>
            next.reject(
              new Error(
                resource === APPS
                  ? "Another worker is still using Mac apps. No action ran. Check the app before continuing."
                  : "Another worker is still using this browser. No action ran. Check the page before continuing.",
              ),
            ),
          15_000,
        );
        try {
          await next.promise;
          permit.check();
        } catch (error) {
          close();
          throw error;
        } finally {
          clearTimeout(timer);
          permit.signal.removeEventListener("abort", abort);
        }
      }
      return { ...permit, close };
    },
    holdScreen(resource: string, botId: string, signal: AbortSignal) {
      signal.throwIfAborted();
      const state = log.state();
      if (state.leases[browserResource(botId)]?.holder === HUMAN) throw new ScreenUnavailable(HUMAN);
      if (state.bots[botId]?.paused && state.leases[DESKTOP]?.holder === HUMAN) throw new ScreenUnavailable(HUMAN);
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
        if (event.type === "lease.changed" && event.resource === browserResource(botId) && event.holder === HUMAN)
          controller.abort(new ScreenUnavailable(HUMAN));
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
          if (
            scope.owned &&
            (resource !== APPS || !log.state().bots[botId]?.turn) &&
            !(controller.signal.reason instanceof ScreenUnavailable)
          )
            release(resource, botId);
        },
      };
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
