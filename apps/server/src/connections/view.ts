import type { ToolGroup } from "@chitti/core/protocol";
import { toolGroup } from "@chitti/core/rules.logic";
import { z } from "zod";
import type { Chitti } from "../app.ts";
import { hostOf } from "../logins/hosts.logic.ts";
import { ACCOUNT_NAME, appStatuses, executorState } from "./catalog.logic.ts";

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
      const names: Record<string, Set<string>> = {};
      const examples: Record<string, Partial<Record<ToolGroup, string[]>>> = {};
      for (const t of tools) {
        const seen = names[t.integration] ?? new Set<string>();
        seen.add(t.address.split(".").slice(4).join("."));
        names[t.integration] = seen;
        const group = toolGroup(t.address);
        const byGroup = examples[t.integration] ?? {};
        const list = byGroup[group] ?? [];
        if (list.length < 2) list.push(t.address.split(".").slice(-2).join("."));
        byGroup[group] = list;
        examples[t.integration] = byGroup;
      }
      const counts = Object.fromEntries(Object.entries(names).map(([k, v]) => [k, v.size]));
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
    kriyan: chitti.kriyanAuth ? { connected: chitti.kriyanAuth.connected() } : null,
    passkeys: passkeySites.map((s) => hostOf(s) ?? s),
  };
}

export async function connectionsView(chitti: Chitti) {
  if (cache && Date.now() - cache.at < 20_000) return cache.value;
  const value = await build(chitti);
  cache = { at: Date.now(), value };
  return value;
}

export const AddAccountRequest = z.object({ app: z.string(), name: z.string().regex(ACCOUNT_NAME) });

export async function addAccount(chitti: Chitti, request: z.infer<typeof AddAccountRequest>, origin: string) {
  if (!chitti.executor) return { error: "Executor isn't set up on this Mac" };
  const app = (await connectionsView(chitti)).apps.find((a) => a.key === request.app);
  if (!app?.integration) return { error: `Add ${app?.name ?? request.app} in Executor first.` };
  if (app.accounts.some((a) => a.name === request.name))
    return { error: `${app.name} already has an account named ${request.name}.` };
  cache = null;
  return chitti.executor.addAccount(app.integration, request.name, `${origin}/api/connections/callback`);
}

export async function completeAccount(chitti: Chitti, state: string | null, code: string | null, error: string | null) {
  if (error) return { error: error === "access_denied" ? "You didn't allow it, so nothing was connected." : error };
  if (!chitti.executor || !state || !code)
    return { error: "This sign-in link is incomplete. Start again from Connections." };
  cache = null;
  return chitti.executor.completeAccount(executorState(state), code);
}
