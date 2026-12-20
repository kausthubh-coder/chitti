import { type ApprovalCard, DEFAULT_SCREEN_ACCESS, type RunOrigin } from "@chitti/core/protocol";
import type { Cards } from "../cards/cards.ts";
import { actionDigest } from "../cards/execution.ts";
import type { EventLog } from "../events/eventLog.ts";
import { autoAcceptBrowserUse, ScreenPrompt } from "../harness/browserUse.logic.ts";
import type { ScreenSurface } from "./screenJournal.ts";
import type { screenRuns } from "./screenRuns.ts";

export function screenConsent(log: EventLog, cards: Cards, runs: ReturnType<typeof screenRuns>, hostName: string) {
  const decisions = new Map<string, Map<string, boolean>>();
  const pending = new Map<AbortController, { botId: string; surface: ScreenSurface }>();
  const granted = new Map<string, Set<string>>();
  const appKey = (botId: string, origin: RunOrigin, app: string) =>
    actionDigest({ botId, origin, app, hostName, turnId: log.state().bots[botId]?.turn?.id });

  return {
    forget(botId: string, surface?: ScreenSurface) {
      if (surface !== "browser") granted.delete(botId);
      if (!surface) decisions.delete(botId);
      else {
        const known = decisions.get(botId);
        if (known) for (const key of known.keys()) if (key.startsWith(`${surface}:`)) known.delete(key);
      }
      for (const [controller, request] of pending) {
        if (request.botId === botId && (!surface || surface === request.surface)) controller.abort();
      }
    },
    approvedApp(botId: string, origin: RunOrigin, app: string) {
      return granted.get(botId)?.has(appKey(botId, origin, app)) === true;
    },
    async decide(botId: string, surface: ScreenSurface, origin: RunOrigin, raw: unknown, signal: AbortSignal) {
      const prompt = ScreenPrompt.safeParse(raw);
      const bot = log.state().bots[botId];
      if (!prompt.success || !bot?.turn || bot.turn.stopped) return false;
      const { runId, meta } = prompt.data;
      const turnId = bot.turn.id;
      const permit = runs.prompt(botId, surface, runId);
      const access = bot.bot.screenAccess ?? DEFAULT_SCREEN_ACCESS;
      const rows: ApprovalCard["rows"] = [];
      let title: string;
      let app: string | undefined;
      if (meta.connector_id === "browser-use") {
        if (surface !== "browser" || !access.browser || !autoAcceptBrowserUse(meta)) return false;
        if (meta.tool_name === "access_browser_origin") return true;
        if (access.downloads !== "ask") return access.downloads === "allow";
        const site = new URL(meta.origin);
        title = `Let ${botId} download from ${site.host} this turn?`;
        rows.push(["From", site.origin], ["Access", "Downloads from this site until the turn ends"]);
      } else {
        if (surface !== "computer" || !access.mac) return false;
        app = meta.tool_params.app;
        const name = meta.tool_params_display[0].value;
        title = `Let ${botId} use ${name} this turn?`;
        rows.push(["Computer", hostName], ["App", app], ["Access", "Read and control this app for the current turn"]);
        if (meta.riskLevel) rows.push(["Risk", meta.riskLevel]);
        if (meta.subtitle) rows.push(["Warning", meta.subtitle]);
      }
      const digest = actionDigest({ surface, botId, origin, turnId, title, rows });
      const key = `${surface}:${digest}`;
      const known = decisions.get(botId) ?? new Map<string, boolean>();
      decisions.set(botId, known);
      if (!known.has(key)) {
        const controller = new AbortController();
        pending.set(controller, { botId, surface });
        try {
          const live = cards.approvalSignal(botId, AbortSignal.any([signal, permit, controller.signal]));
          const { answer } = await cards.askApproval(
            botId,
            {
              type: "approval",
              action: "other",
              origin,
              title,
              rows,
              answerOnCard: true,
              confirm: "Allow this turn",
              decline: "Don't",
            },
            digest,
            live,
          );
          if (live.aborted || log.state().bots[botId]?.turn?.id !== turnId) return false;
          runs.prompt(botId, surface, runId);
          if (!answer) return false;
          known.set(key, answer.type === "approve");
        } finally {
          pending.delete(controller);
        }
      }
      const allowed = known.get(key) === true;
      if (app) {
        const apps = granted.get(botId) ?? new Set<string>();
        if (allowed) apps.add(appKey(botId, origin, app));
        else apps.delete(appKey(botId, origin, app));
        granted.set(botId, apps);
      }
      return allowed;
    },
  };
}
