import { APPS, browserResource } from "@chitti/core/protocol";
import type { Cards } from "../cards/cards.ts";
import { manualApproval } from "../cards/ledger.ts";
import type { EventLog } from "../events/eventLog.ts";
import type { Leases } from "../leases/leases.ts";
import type { ChittiChrome } from "../logins/chittiChrome.ts";
import { createBrowserRecovery } from "./browserRecovery.ts";

export type ScreenTools = ReturnType<typeof createScreenTools>;

export function createScreenTools(
  log: EventLog,
  leases: Leases,
  cards: Cards,
  chromeFor: (botId: string) => Promise<ChittiChrome>,
  recoveryMs?: number,
) {
  const recovery = createBrowserRecovery(log, recoveryMs);
  const blocked = new Map<string, string>();
  const checks = new Map<string, ReturnType<typeof recovery.check>>();
  const reportBlocked = (botId: string, reason: string) => {
    if (blocked.has(botId)) return;
    blocked.set(botId, reason);
    void cards
      .ask(botId, { type: "blocked", reason, screen: "tab", target: null }, cards.approvalSignal(botId))
      .finally(() => blocked.delete(botId));
  };

  async function browserHealth(
    botId: string,
    chrome: ChittiChrome,
    permit: ReturnType<Leases["holdScreen"]>,
    targetId?: string,
  ) {
    const reason = blocked.get(botId);
    if (reason) return { status: "blocked" as const, reason };
    const key = `${botId}:${targetId ?? ""}`;
    const pending = checks.get(key);
    if (pending) return pending;
    const check = recovery
      .check(botId, chrome, permit.signal, permit.check, targetId)
      .then((health) => {
        if (health.status === "blocked") reportBlocked(botId, health.reason!);
        return health;
      })
      .finally(() => checks.delete(key));
    checks.set(key, check);
    return check;
  }

  function manualReviewPending(botId: string, surface: "browser" | "computer") {
    const screen = surface === "browser" ? "tab" : "desktop";
    return Object.values(log.state().cards).some((item) => {
      if (item.status !== "open" || (screen === "tab" && item.botId !== botId)) return false;
      if (item.card.type === "blocked") return !!item.card.approvalId && item.card.screen === screen;
      const manual = manualApproval(item);
      return !!manual && (manual.screen ?? "tab") === screen && (manual.execution?.expiresAt ?? Infinity) > Date.now();
    });
  }

  return {
    browserHealth,
    async guard(botId: string, surface: unknown, wait: boolean, signal: AbortSignal) {
      if (surface !== "browser" && surface !== "computer") return new Response("Unknown screen", { status: 400 });
      let permit: ReturnType<Leases["holdScreen"]> | undefined;
      const checkReview = () => {
        if (manualReviewPending(botId, surface))
          throw new Error("This screen is waiting for Kausthubh to review and complete the action.");
      };
      try {
        checkReview();
        permit = leases.holdScreen(surface === "computer" ? APPS : browserResource(botId), botId, signal);
        if (surface === "browser") {
          const health = await browserHealth(botId, await chromeFor(botId), permit);
          if (health.status !== "ready") throw new Error(health.reason);
        }
        checkReview();
        permit.check();
        if (!wait) {
          permit.close();
          return Response.json({ ok: true });
        }
        const held = permit;
        const encoder = new TextEncoder();
        let detach: (() => void) | undefined;
        return new Response(
          new ReadableStream({
            start(stream) {
              const send = (value: object) => stream.enqueue(encoder.encode(`${JSON.stringify(value)}\n`));
              const revoke = (reason: string) => {
                detach?.();
                send({ error: reason });
                stream.close();
                held.close();
              };
              const onAbort = () => revoke((held.signal.reason as Error)?.message ?? "The screen lease ended.");
              const unsubscribe = log.subscribe((event) => {
                if (event.type === "item.added" && event.item.kind === "card" && manualReviewPending(botId, surface))
                  revoke("This screen is waiting for Kausthubh to review and complete the action.");
              });
              detach = () => {
                unsubscribe();
                held.signal.removeEventListener("abort", onAbort);
              };
              send({ ok: true });
              held.signal.addEventListener("abort", onAbort, { once: true });
            },
            cancel() {
              detach?.();
              held.close();
            },
          }),
          { headers: { "content-type": "application/x-ndjson" } },
        );
      } catch (error) {
        permit?.close();
        return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 409 });
      }
    },
    close() {
      for (const botId of blocked.keys()) cards.stopApprovals(botId);
      recovery.close();
    },
  };
}
