import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { looksLikeKey } from "../cto/cto.logic.ts";
import type { PluginGate } from "../plugins/plugins.ts";
import { defineTool } from "../tools/gateway.ts";

const serviceName = z.string().regex(/^[a-zA-Z][a-zA-Z0-9._-]{0,63}$/);
const TIMEOUT_MS = 3000;

type Service = { name: string; url: string };

function services(home: string, service?: string): Service[] {
  let catalog: Service[];
  try {
    const data: unknown = JSON.parse(readFileSync(join(home, "health.json"), "utf8"));
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error();
    const entries = Object.entries(data);
    if (!entries.length || entries.length > 32) throw new Error();
    catalog = entries.map(([name, value]) => {
      if (!serviceName.safeParse(name).success || looksLikeKey(name) || typeof value !== "string") throw new Error();
      const url = URL.parse(value);
      if (!url || !/^https?:\/\/[^/]/i.test(value) || /[?#\s\\]/.test(value)) throw new Error();
      if (url.username || url.password || looksLikeKey(decodeURIComponent(value))) throw new Error();
      return { name, url: url.href };
    });
  } catch {
    throw new Error(
      "Ask Kausthubh to check health.json. Use named HTTP or HTTPS endpoints without credentials, query strings or fragments.",
    );
  }
  if (!service) return catalog;
  const match = catalog.find((entry) => entry.name === service);
  if (!match) throw new Error("That service is not configured.");
  return [match];
}

async function check({ name, url }: Service, signal: AbortSignal) {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      credentials: "omit",
      redirect: "manual",
      signal: AbortSignal.any([signal, timeout]),
    });
    await response.body?.cancel();
    return `${name}: ${response.ok ? "healthy" : "unhealthy"} (HTTP ${response.status})`;
  } catch {
    if (signal.aborted) throw new Error("Service check cancelled.");
    return `${name}: ${timeout.aborted ? "timed out" : "unreachable"}`;
  }
}

export function serviceHealthTool(home: string, gate: PluginGate) {
  return defineTool({
    name: "service_health",
    description:
      "Check one service by its configured name, or omit service to check all. Returns HTTP status only. Never pass a URL or credentials.",
    available: gate.available("health"),
    input: z.strictObject({ service: serviceName.optional() }),
    async run({ service }, { botId, signal }) {
      let approvalTargets: Service[] | undefined;
      return gate.perform(
        "health",
        "read",
        botId,
        "service_health",
        { title: `Let ${botId} check service health?`, rows: [["Service", service ?? "All configured services"]] },
        signal,
        () => {
          approvalTargets = services(home, service);
          return approvalTargets;
        },
        async () => {
          const selected = approvalTargets ?? services(home, service);
          const results = await Promise.all(selected.map((entry) => check(entry, signal)));
          return results.join("\n");
        },
      );
    },
  });
}
