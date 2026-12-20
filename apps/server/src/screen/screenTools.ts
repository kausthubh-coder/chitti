import { APPS, browserResource, CHAT_ORIGIN, HUMAN, type RunOrigin } from "@chitti/core/protocol";
import { ruleForOrigin } from "@chitti/core/rules.logic";
import type { Cards } from "../cards/cards.ts";
import { actionDigest } from "../cards/execution.ts";
import { closeCard } from "../cards/ledger.ts";
import type { EventLog } from "../events/eventLog.ts";
import { ComputerPrompt } from "../harness/browserUse.logic.ts";
import type { Leases } from "../leases/leases.ts";
import type { ChittiChrome } from "../logins/chittiChrome.ts";
import { browserComputer } from "./browserComputer.ts";
import type { BrowserDiagnostics } from "./browserDiagnostics.ts";
import { createBrowserRecovery } from "./browserRecovery.ts";

export type ScreenTools = ReturnType<typeof createScreenTools>;

type BlockedTab = {
  botId: string;
  failures: number;
  retryAt: number;
  reason: string;
  targetId?: string;
  cardId: string;
  turnId?: string;
  answered: AbortController;
};

export function createScreenTools(
  log: EventLog,
  leases: Leases,
  cards: Cards,
  chromeFor: (botId: string) => Promise<ChittiChrome>,
  report?: (line: string) => void,
  diagnostics?: BrowserDiagnostics,
  connectBrowser?: (botId: string) => Promise<string>,
) {
  const visual = browserComputer(leases, chromeFor);
  const recovery = createBrowserRecovery(log, report, diagnostics);
  const appDecisions = new Map<string, Map<string, boolean>>();
  const blocked = new Set<BlockedTab>();
  const handoffs = new Set<string>();
  const checks = new Map<string, ReturnType<typeof recovery.check>>();
  const unsubscribe = log.subscribe((event) => {
    if (event.type === "lease.changed" && event.holder === HUMAN && event.resource.startsWith("browser:")) {
      visual.forget(event.resource.slice("browser:".length));
      handoffs.add(event.resource);
      return;
    }
    if (event.type !== "turn.ended" && event.type !== "turn.stopped" && event.type !== "bot.deleted") return;
    visual.forget(event.botId);
    appDecisions.delete(event.botId);
    if (event.type === "bot.deleted") {
      handoffs.delete(browserResource(event.botId));
      recovery.forget(event.botId);
    }
    for (const stuck of blocked) {
      if (stuck.botId !== event.botId || (event.type !== "bot.deleted" && stuck.turnId !== event.turnId)) continue;
      blocked.delete(stuck);
      if (event.type === "turn.ended") {
        const card = log.state().cards[stuck.cardId];
        if (card?.heldBy) continue;
        if (card?.status === "open")
          closeCard(log, stuck.cardId, { status: "withdrawn", why: "turn-ended", by: "chitti", via: "chitti" });
      }
      stuck.answered.abort();
    }
  });
  const reportBlocked = (botId: string, reason: string, targetId?: string, turnId?: string) => {
    if ([...blocked].some((tab) => tab.botId === botId && tab.targetId === targetId)) return;
    const answered = new AbortController();
    const cardId = crypto.randomUUID();
    const tab = { botId, reason, targetId, cardId, turnId, answered, failures: 0, retryAt: 0 };
    blocked.add(tab);
    void cards
      .ask(botId, { type: "blocked", reason, screen: "tab", target: null }, answered.signal, null, cardId)
      .finally(() => {
        blocked.delete(tab);
      });
  };

  async function recheck(
    botId: string,
    chrome: ChittiChrome,
    permit: ReturnType<Leases["holdScreen"]>,
    stuck: BlockedTab,
  ) {
    if (Date.now() < stuck.retryAt)
      return {
        status: "blocked" as const,
        reason:
          "The same tab is still waiting for Take over. Stop retrying. Continue independent work and report what remains.",
      };
    const ready = await recovery.responds(botId, chrome, permit.signal, stuck.targetId);
    permit.check();
    if (!ready) {
      if (++stuck.failures >= 2) stuck.retryAt = Date.now() + Math.min(15000, 2000 * 2 ** (stuck.failures - 2));
      return { status: "blocked" as const, reason: stuck.reason };
    }
    blocked.delete(stuck);
    stuck.answered.abort();
    return { status: "recovered" as const, reason: "Chrome is answering again. Look at the page before acting." };
  }

  async function browserHealth(
    botId: string,
    chrome: ChittiChrome,
    permit: ReturnType<Leases["holdScreen"]>,
    targetId?: string,
  ) {
    const turnId = log.state().bots[botId]?.turn?.id;
    const waiting = [...blocked].filter((tab) => tab.botId === botId);
    const stuck = waiting.find((tab) => !targetId || !tab.targetId || targetId === tab.targetId);
    for (const tab of waiting) {
      if (tab === stuck || Date.now() < tab.retryAt) continue;
      const otherKey = JSON.stringify([botId, turnId, tab.cardId]);
      if (checks.has(otherKey)) continue;
      const background = leases.holdScreen(browserResource(botId), botId, tab.answered.signal);
      const probe = recheck(botId, chrome, background, tab).finally(() => {
        background.close();
        checks.delete(otherKey);
      });
      checks.set(otherKey, probe);
      void probe.catch(() => {});
    }
    const key = JSON.stringify([botId, turnId, stuck?.cardId ?? targetId]);
    const pending = checks.get(key);
    if (pending) {
      const result = await pending;
      permit.check();
      return result;
    }
    const check = (async () => {
      if (handoffs.delete(browserResource(botId))) {
        if (stuck) stuck.retryAt = 0;
        else if (await recovery.responds(botId, chrome, permit.signal, targetId)) {
          permit.check();
          return { status: "ready" as const };
        }
        permit.check();
      }
      if (stuck) return recheck(botId, chrome, permit, stuck);
      const health = await recovery.check(botId, chrome, permit.signal, permit.check, targetId);
      permit.check();
      if (health.status === "blocked" && log.state().bots[botId]?.turn?.id === turnId)
        reportBlocked(botId, health.reason!, health.targetId, turnId);
      return health;
    })().finally(() => checks.delete(key));
    checks.set(key, check);
    return check;
  }

  return {
    browserHealth,
    computer: visual.tool,
    async guard(
      botId: string,
      surface: unknown,
      wait: boolean,
      signal: AbortSignal,
      origin: RunOrigin = CHAT_ORIGIN,
      appPrompt?: unknown,
    ) {
      if (surface !== "browser" && surface !== "computer") return new Response("Unknown screen", { status: 400 });
      let permit: ReturnType<Leases["holdScreen"]> | undefined;
      try {
        if (appPrompt !== undefined) {
          const prompt = ComputerPrompt.safeParse(appPrompt);
          const turn = log.state().bots[botId]?.turn;
          if (!prompt.success || !turn || turn.stopped || surface !== "computer" || wait)
            throw new Error("Invalid Mac app request.");
          leases.checkScreen(APPS, botId);
          const {
            tool_params: { app },
            tool_params_display: [{ value: name }],
            subtitle,
            riskLevel,
          } = prompt.data;
          const key = actionDigest({ app, name, riskLevel, subtitle, turnId: turn.id, botId, origin });
          const decisions = appDecisions.get(botId) ?? new Map<string, boolean>();
          appDecisions.set(botId, decisions);
          if (!decisions.has(key)) {
            const approvalSignal = cards.approvalSignal(botId, signal);
            const rows: [string, string][] = [
              ["App", app],
              ["Access", "Read and control this app for the current turn"],
            ];
            if (riskLevel) rows.push(["Risk", riskLevel]);
            if (subtitle) rows.push(["Warning", subtitle]);
            const { answer } = await cards.askApproval(
              botId,
              {
                type: "approval",
                action: "other",
                origin,
                title: `Let ${botId} use ${name} this turn?`,
                rows,
                confirm: "Allow this turn",
                decline: "Don't",
              },
              key,
              approvalSignal,
            );
            leases.checkScreen(APPS, botId);
            if (approvalSignal.aborted || log.state().bots[botId]?.turn?.id !== turn.id)
              throw new Error("The Mac request ended.");
            decisions.set(key, answer?.type === "approve");
          }
          return Response.json({ ok: decisions.get(key) });
        }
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
        const resource = surface === "computer" ? APPS : browserResource(botId);
        permit = wait ? await leases.holdAction(resource, botId, signal) : leases.holdScreen(resource, botId, signal);
        if (surface === "browser") {
          if (wait) visual.forget(botId);
          const health = await browserHealth(botId, await chromeFor(botId), permit);
          if (health.status !== "ready") throw new Error(health.reason);
          if (wait && connectBrowser) {
            permit.check();
            try {
              await connectBrowser(botId);
            } catch {
              permit.check();
              throw new Error(
                `Chrome extension unavailable. Use browser_computer with action {type:"look"} on this tab. No input was sent.`,
              );
            }
          }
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
                held.close();
                send({ error: reason });
                stream.close();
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
      unsubscribe();
      for (const stuck of blocked) {
        cards.stopApprovals(stuck.botId);
        stuck.answered.abort();
      }
      blocked.clear();
      recovery.close();
    },
  };
}
