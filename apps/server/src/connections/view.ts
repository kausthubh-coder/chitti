import type { NewLogin, ToolGroup } from "@chitti/core/protocol";
import { toolGroup } from "@chitti/core/rules.logic";
import { z } from "zod";
import type { Chitti } from "../app.ts";
import { signInHost, siteOf } from "../logins/hosts.logic.ts";
import { ACCOUNT_NAME, appStatuses, CATALOG, executorState, serverKey } from "./catalog.logic.ts";

type ConnectionServices = Pick<Chitti, "executor" | "kriyanAuth" | "logins" | "githubTokens" | "githubIdentity">;

const cache = new WeakMap<ConnectionServices, { at: number; value: Awaited<ReturnType<typeof build>> }>();

async function build(chitti: ConnectionServices) {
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
      id: i.id,
      title: i.title,
      account: i.account,
      host: i.host!,
      site: siteOf(i.host!),
      method: passkeySites.some((s) => i.host!.endsWith(s)) ? "passkey" : "password",
    }))
    .sort((a, b) => a.host.localeCompare(b.host) || (a.account ?? "").localeCompare(b.account ?? ""));
  return {
    consoleUrl: executor?.consoleUrl ?? null,
    executorError,
    apps,
    logins,
    vault: { name: "agent", items: items.length },
  };
}

export async function connectionsView(chitti: ConnectionServices) {
  let entry = cache.get(chitti);
  if (!entry || Date.now() - entry.at >= 20_000) {
    entry = { at: Date.now(), value: await build(chitti) };
    cache.set(chitti, entry);
  }
  return { ...entry.value, kriyan: chitti.kriyanAuth ? { connected: chitti.kriyanAuth.connected() } : null };
}

export const AddAccountRequest = z.object({
  app: z.string(),
  name: z.string().regex(ACCOUNT_NAME),
  token: z.string().trim().min(1).optional(),
});

export const AddServerRequest = z.object({ url: z.string().trim().url() });

const failed = (error: unknown) => ({ error: error instanceof Error ? error.message : String(error) });

export async function addAccount(
  chitti: ConnectionServices,
  request: z.infer<typeof AddAccountRequest>,
  origin: string,
) {
  const executor = chitti.executor;
  if (!executor) return { error: "Executor isn't set up on this Mac" };
  const app = (await connectionsView(chitti)).apps.find((a) => a.key === request.app);
  const listed = CATALOG.find((c) => c.key === request.app);
  if (!app) return { error: `Chitti doesn't know ${request.app}.` };
  const existing = app.accounts.find((a) => a.name === request.name && a.state === "connected");
  if (existing) {
    if (request.app === "github" && request.token && chitti.githubTokens) {
      try {
        const identity = await chitti.githubIdentity(request.token);
        if (!identity || (existing.identity && existing.identity.toLowerCase() !== identity.toLowerCase()))
          return { error: "Use a token for this GitHub account." };
        await chitti.githubTokens.save(request.name, request.token);
        return { connected: true as const };
      } catch {
        return { error: "Chitti couldn't save the GitHub token." };
      }
    }
    return { error: `${app.name} already has an account named ${request.name}.` };
  }
  if (app.signIn === "token" && !request.token) return { error: `Paste a ${app.name} token to connect it.` };
  cache.delete(chitti);
  try {
    let integration = app.integration;
    if (!integration) {
      if (!listed || listed.connect.kind === "google") return { error: `Add ${app.name} in Executor first.` };
      await executor.addServer(listed.connect.slug, listed.name, listed.connect.url, app.signIn);
      integration = listed.connect.slug;
    }
    if (request.token) {
      const result = await executor.addToken(integration, request.name, request.token);
      if ("connected" in result && result.connected && request.app === "github" && chitti.githubTokens) {
        try {
          await chitti.githubTokens.save(request.name, request.token);
        } catch {
          return { error: "GitHub connected. Chitti couldn't save its token for webhook setup." };
        }
      }
      return result;
    }
    return await executor.addAccount(integration, request.name, `${origin}/api/connections/callback`);
  } catch (error) {
    return failed(error);
  }
}

export async function addServer(chitti: ConnectionServices, request: z.infer<typeof AddServerRequest>, origin: string) {
  const executor = chitti.executor;
  if (!executor) return { error: "Executor isn't set up on this Mac" };
  const key = serverKey(request.url);
  if (!key) return { error: "Paste the server's https address, like https://mcp.example.com/mcp." };
  if (CATALOG.some((c) => c.key === key)) return addAccount(chitti, { app: key, name: "main" }, origin);
  const known = (await connectionsView(chitti)).apps.find((a) => a.key === key);
  try {
    if (!known?.integration) {
      const found = await executor.probe(request.url);
      if (!found?.registrationEndpoint)
        return {
          error: "That server doesn't let apps sign in on their own. Add it in Executor with a token or an OAuth app.",
        };
      await executor.addServer(key, key[0]!.toUpperCase() + key.slice(1), request.url, "oauth");
    }
    cache.delete(chitti);
    return await executor.addAccount(known?.integration ?? key, "main", `${origin}/api/connections/callback`);
  } catch (error) {
    return failed(error);
  }
}

export async function completeAccount(
  chitti: ConnectionServices,
  state: string | null,
  code: string | null,
  error: string | null,
) {
  if (error) return { error: error === "access_denied" ? "You didn't allow it, so nothing was connected." : error };
  if (!chitti.executor || !state || !code)
    return { error: "This sign-in link is incomplete. Start again from Connections." };
  cache.delete(chitti);
  return chitti.executor.completeAccount(executorState(state), code);
}

export async function addLogin(chitti: ConnectionServices, request: NewLogin) {
  if (!chitti.logins) return { ok: false as const, error: "1Password isn't set up on this Mac." };
  const host = signInHost(request.host);
  if (!host) return { ok: false as const, error: "Enter the website's address, like github.com." };
  const saved = await chitti.logins.source.save(host, request).catch(() => null);
  if (!saved) return { ok: false as const, error: "1Password didn't save it. Try again." };
  if (!saved.created) return { ok: false as const, error: `A login for ${host} is already in the agent vault.` };
  cache.delete(chitti);
  return { ok: true as const, host, id: saved.id };
}
