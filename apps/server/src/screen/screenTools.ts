import { APPS, browserResource, CHAT_ORIGIN, type RunOrigin } from "@chitti/core/protocol";
import { ruleForOrigin } from "@chitti/core/rules.logic";
import type { Cards } from "../cards/cards.ts";
import { actionDigest } from "../cards/execution.ts";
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
) {
  const recovery = createBrowserRecovery(log);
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

  return {
    browserHealth,
    async guard(botId: string, surface: unknown, wait: boolean, signal: AbortSignal, origin: RunOrigin = CHAT_ORIGIN) {
      if (surface !== "browser" && surface !== "computer") return new Response("Unknown screen", { status: 400 });
      let permit: ReturnType<Leases["holdScreen"]> | undefined;
      try {
        if (surface === "computer" && ruleForOrigin(origin, "allow", "mac-apps") === "ask") {
          const approvalSignal = cards.approvalSignal(botId, signal);
          const { answer } = await cards.askApproval(
            botId,
            {
              type: "approval",
              action: "other",
              origin,
              title: `Let ${botId} use the Mac's apps?`,
              rows: [["Screen", "Mac apps"]],
              confirm: "Allow",
              decline: "Don't",
            },
            actionDigest({ resource: APPS, botId, origin }),
            approvalSignal,
          );
          if (answer?.type !== "approve" || approvalSignal.aborted)
            return Response.json({ error: "Using the Mac's apps needs Kausthubh's approval." }, { status: 409 });
          signal = approvalSignal;
        }
        permit = leases.holdScreen(surface === "computer" ? APPS : browserResource(botId), botId, signal);
        if (surface === "browser") {
          const health = await browserHealth(botId, await chromeFor(botId), permit);
          if (health.status !== "ready") throw new Error(health.reason);
        }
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
              detach = () => held.signal.removeEventListener("abort", onAbort);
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
