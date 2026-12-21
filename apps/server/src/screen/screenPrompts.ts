import { DEFAULT_SCREEN_ACCESS, type RunOrigin } from "@chitti/core/protocol";
import { grantFor } from "../approvals/approvals.logic.ts";
import type { Approvals } from "../approvals/approvals.ts";
import type { EventLog } from "../events/eventLog.ts";
import { ScreenPrompt } from "../harness/browserUse.logic.ts";
import type { ScreenSurface } from "./screenJournal.ts";
import type { screenRuns } from "./screenRuns.ts";

const ALLOWED = new Set(["granted", "once", "always"]);

export function screenPrompts(
  log: EventLog,
  approvals: Approvals,
  runs: ReturnType<typeof screenRuns>,
  hostName: string,
) {
  const decided = new Map<string, Map<string, boolean>>();
  const pending = new Map<AbortController, { botId: string; surface: ScreenSurface }>();
  const turnKey = (botId: string, surface: ScreenSurface, site: string) =>
    JSON.stringify([log.state().bots[botId]?.turn?.id, surface, site]);

  async function allow(
    botId: string,
    surface: ScreenSurface,
    origin: RunOrigin,
    signal: AbortSignal,
    request: Parameters<Approvals["ask"]>[1],
  ) {
    const key = turnKey(botId, surface, request.site);
    const known = decided.get(botId) ?? new Map<string, boolean>();
    decided.set(botId, known);
    if (known.has(key)) return known.get(key) === true;
    const turnId = log.state().bots[botId]?.turn?.id;
    const controller = new AbortController();
    pending.set(controller, { botId, surface });
    try {
      const { decision } = await approvals.ask(botId, request, origin, AbortSignal.any([signal, controller.signal]));
      if (controller.signal.aborted || signal.aborted || log.state().bots[botId]?.turn?.id !== turnId) return false;
      if (decision === "unanswered") return false;
      known.set(key, ALLOWED.has(decision));
      return ALLOWED.has(decision);
    } finally {
      pending.delete(controller);
    }
  }

  return {
    forget(botId: string, surface?: ScreenSurface) {
      if (!surface) decided.delete(botId);
      else {
        const known = decided.get(botId);
        if (known) for (const key of known.keys()) if (JSON.parse(key)[1] === surface) known.delete(key);
      }
      for (const [controller, request] of pending)
        if (request.botId === botId && (!surface || surface === request.surface)) controller.abort();
    },
    approvedApp(botId: string, origin: RunOrigin, app: string) {
      return (
        decided.get(botId)?.get(turnKey(botId, "computer", app)) === true ||
        !!grantFor(log.state().bots[botId]?.grants, app, "other", origin)
      );
    },
    async decide(botId: string, surface: ScreenSurface, origin: RunOrigin, raw: unknown, signal: AbortSignal) {
      const prompt = ScreenPrompt.safeParse(raw);
      const bot = log.state().bots[botId];
      if (!prompt.success || !bot?.turn || bot.turn.stopped) return false;
      const { runId, meta } = prompt.data;
      const permit = runs.prompt(botId, surface, runId);
      const access = bot.bot.screenAccess ?? DEFAULT_SCREEN_ACCESS;
      const live = AbortSignal.any([signal, permit]);
      const ask = async (request: Parameters<Approvals["ask"]>[1]) => {
        const allowed = await allow(botId, surface, origin, live, request);
        if (allowed) runs.prompt(botId, surface, runId);
        return allowed;
      };
      if (meta.connector_id === "browser-use") {
        if (surface !== "browser" || !access.browser) return false;
        if (meta.tool_name !== "download_browser_files") return true;
        if (access.downloads !== "ask") return access.downloads === "allow";
        const site = new URL(meta.origin).origin;
        return ask({
          action: "other",
          title: `Let ${botId} download from ${new URL(site).host} this turn?`,
          site,
          rows: [
            ["From", site],
            ["Access", "Downloads from this site until the turn ends"],
          ],
          answerOnCard: true,
          confirm: "Allow this turn",
        });
      }
      if (surface !== "computer" || !access.mac) return false;
      const app = meta.tool_params.app;
      const rows: [string, string][] = [
        ["Computer", hostName],
        ["App", app],
        ["Access", "Read and control this app for the current turn"],
      ];
      if (meta.riskLevel) rows.push(["Risk", meta.riskLevel]);
      if (meta.subtitle) rows.push(["Warning", meta.subtitle]);
      return ask({
        action: "other",
        title: `Let ${botId} use ${meta.tool_params_display[0].value} this turn?`,
        site: app,
        rows,
        answerOnCard: true,
        confirm: "Allow this turn",
      });
    },
  };
}
