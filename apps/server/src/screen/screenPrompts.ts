import { nameOf } from "@chitti/core/bots.logic";
import { plainLabel } from "@chitti/core/cardFacts.logic";
import { DEFAULT_SCREEN_ACCESS, type RunOrigin } from "@chitti/core/protocol";
import type { Approvals } from "../approvals/approvals.ts";
import type { EventLog } from "../events/eventLog.ts";
import { ScreenPrompt } from "../harness/browserUse.logic.ts";

export type ScreenSurface = "browser" | "computer";

export type ScreenPrompts = ReturnType<typeof screenPrompts>;

export function screenPrompts(log: EventLog, approvals: Approvals, hostName: string) {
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
    const turnId = log.state().bots[botId]?.turn?.id;
    if (!turnId) return false;
    const key = turnKey(botId, surface, request.site);
    const known = decided.get(botId) ?? new Map<string, boolean>();
    decided.set(botId, known);
    if (known.has(key)) return known.get(key) === true;
    const controller = new AbortController();
    pending.set(controller, { botId, surface });
    try {
      const allowed = await approvals.ask(botId, request, origin, AbortSignal.any([signal, controller.signal]));
      if (controller.signal.aborted || signal.aborted || log.state().bots[botId]?.turn?.id !== turnId) return false;
      if (allowed === null) return false;
      known.set(key, allowed);
      return allowed;
    } finally {
      pending.delete(controller);
    }
  }

  function forget(botId: string, surface?: ScreenSurface) {
    const known = decided.get(botId);
    for (const key of known?.keys() ?? []) if (!surface || JSON.parse(key)[1] === surface) known?.delete(key);
    for (const [controller, request] of pending)
      if (request.botId === botId && (!surface || surface === request.surface)) controller.abort();
  }

  const unsubscribe = log.subscribe((event) => {
    if (event.type === "turn.ended" || event.type === "turn.stopped" || event.type === "bot.deleted")
      forget(event.botId);
    if (event.type !== "bot.updated" || !event.patch.screenAccess) return;
    if (!event.patch.screenAccess.mac) forget(event.botId, "computer");
    forget(event.botId, "browser");
  });

  return {
    close: unsubscribe,
    async decide(botId: string, surface: ScreenSurface, origin: RunOrigin, raw: unknown, signal: AbortSignal) {
      const prompt = ScreenPrompt.safeParse(raw);
      const bot = log.state().bots[botId];
      if (!prompt.success || !bot || bot.turn?.stopped) return false;
      const meta = prompt.data;
      const access = bot.bot.screenAccess ?? DEFAULT_SCREEN_ACCESS;
      const ask = (request: Parameters<Approvals["ask"]>[1]) => allow(botId, surface, origin, signal, request);
      if (meta.connector_id === "browser-use") {
        if (surface !== "browser" || !access.browser) return false;
        if (meta.tool_name !== "download_browser_files") return true;
        if (access.downloads !== "ask") return access.downloads === "allow";
        const site = new URL(meta.origin).origin;
        return ask({
          action: "use",
          title: `Let ${nameOf(log.state(), botId)} download from ${new URL(site).host} this turn?`,
          site,
          rows: [["Access", "Downloads from this site until the turn ends"]],
          answerOnCard: true,
          confirm: "Allow this turn",
        });
      }
      if (surface !== "computer" || !access.mac) return false;
      const app = meta.tool_params.app;
      const rows: [string, string][] = [
        ["Computer", hostName],
        ["Access", "Read and control this app for the current turn"],
      ];
      if (meta.riskLevel) rows.push(["Risk", plainLabel(meta.riskLevel)]);
      if (meta.subtitle) rows.push(["Warning", meta.subtitle]);
      return ask({
        action: "use",
        title: `Let ${nameOf(log.state(), botId)} use ${meta.tool_params_display[0].value} this turn?`,
        site: app,
        rows,
        answerOnCard: true,
        confirm: "Allow this turn",
      });
    },
  };
}
