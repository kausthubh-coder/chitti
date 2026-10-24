import type { ToolGroup } from "@chitti/core/protocol";
import { toolGroup } from "@chitti/core/rules.logic";
import type { Chitti } from "../app.ts";
import { hostOf } from "../logins/hosts.logic.ts";
import { appStatuses } from "./catalog.logic.ts";

let cache: { at: number; value: Awaited<ReturnType<typeof build>> } | null = null;

async function build(chitti: Chitti) {
  const executor = chitti.executor;
  let executorError: string | null = null;
  let apps = appStatuses([], [], {}, Date.now());
  if (executor) {
    try {
      const [integrations, connections, tools] = await Promise.all([
        executor.integrations(),
        executor.connections(),
        executor.tools(),
      ]);
      const counts: Record<string, number> = {};
      const examples: Record<string, Partial<Record<ToolGroup, string[]>>> = {};
      for (const t of tools) {
        counts[t.integration] = (counts[t.integration] ?? 0) + 1;
        const group = toolGroup(t.address);
        const byGroup = examples[t.integration] ?? {};
        const list = byGroup[group] ?? [];
        if (list.length < 2) list.push(t.address.split(".").slice(-2).join("."));
        byGroup[group] = list;
        examples[t.integration] = byGroup;
      }
      apps = appStatuses(integrations, connections, counts, Date.now(), examples);
    } catch (error) {
      executorError = error instanceof Error ? error.message : String(error);
    }
  } else executorError = "Executor isn't set up on this Mac";
  const items = chitti.logins ? await chitti.logins.source.list().catch(() => []) : [];
  const passkeySites = chitti.logins ? await chitti.logins.passkeys.sites().catch(() => []) : [];
  const logins = items
    .filter((i) => i.category === "LOGIN" && i.host)
    .map((i) => ({
      title: i.title,
      host: i.host!,
      method: passkeySites.some((s) => i.host!.endsWith(s)) ? "passkey" : "password",
    }))
    .filter((l, i, all) => all.findIndex((x) => x.host === l.host) === i)
    .sort((a, b) => a.host.localeCompare(b.host));
  return {
    consoleUrl: executor?.consoleUrl ?? null,
    executorError,
    apps,
    logins,
    vault: { name: "agent", items: items.length },
    passkeys: passkeySites.map((s) => hostOf(s) ?? s),
  };
}

export async function connectionsView(chitti: Chitti) {
  if (cache && Date.now() - cache.at < 20_000) return cache.value;
  const value = await build(chitti);
  cache = { at: Date.now(), value };
  return value;
}
