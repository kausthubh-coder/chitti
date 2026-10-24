import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type AuthMethod = {
  kind: string;
  template: string;
  oauth?: { authorizationUrl: string } | null;
};
export type Integration = { slug: string; name: string; description: string; kind: string; authMethods?: AuthMethod[] };
type OAuthClient = { owner: "org" | "user"; slug: string; grant: string; authorizationUrl: string };
export type AddAccountResult = { url: string } | { connected: true } | { error: string };
export type CompleteAccountResult = { integration: string; name: string; identity: string | null } | { error: string };
export type Connection = {
  owner: string;
  name: string;
  integration: string;
  identityLabel: string | null;
  lastHealth: { status: string } | null;
};
export type ExecutorTool = { address: string; integration: string; name: string; description: string | null };
export type CallResult = { status: "completed" | "paused"; text: string; isError: boolean; executionId: string | null };

export interface Executor {
  readonly consoleUrl: string | null;
  integrations(): Promise<Integration[]>;
  connections(): Promise<Connection[]>;
  tools(integration?: string): Promise<ExecutorTool[]>;
  call(path: string, args: unknown): Promise<CallResult>;
  addAccount(integration: string, name: string, redirectUri: string): Promise<AddAccountResult>;
  completeAccount(state: string, code: string): Promise<CompleteAccountResult>;
  resume(executionId: string, action: "accept" | "decline"): Promise<CallResult>;
}

export function readEnvFile(path: string): Record<string, string> {
  if (!existsSync(path)) return {};
  return Object.fromEntries(
    readFileSync(path, "utf8")
      .split("\n")
      .filter((l) => /^[A-Z0-9_]+=/.test(l))
      .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^["']|["']$/g, "")]),
  );
}

export const ADMIN_INTEGRATION = "executor";

export function executorFromSecrets(secretsDir: string): Executor | null {
  const env = readEnvFile(join(secretsDir, "executor.env"));
  const base = env.EXECUTOR_LOCAL_URL ?? env.EXECUTOR_URL;
  if (!base || !env.EXECUTOR_API_KEY) return null;
  return httpExecutor(base, env.EXECUTOR_API_KEY, env.EXECUTOR_URL ?? null);
}

export function httpExecutor(base: string, key: string, consoleUrl: string | null): Executor {
  const api = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
    const res = await fetch(`${base.replace(/\/$/, "")}/api${path}`, {
      ...init,
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json", ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`Executor answered ${res.status} for ${path}`);
    return (await res.json()) as T;
  };
  const toResult = (r: {
    status: "completed" | "paused";
    text: string;
    isError?: boolean;
    structured?: { executionId?: string };
  }): CallResult => ({
    status: r.status,
    text: r.text,
    isError: Boolean(r.isError),
    executionId: r.structured?.executionId ?? null,
  });
  return {
    consoleUrl,
    integrations: async () => (await api<Integration[]>("/integrations")).filter((i) => i.slug !== ADMIN_INTEGRATION),
    connections: () => api<Connection[]>("/connections"),
    tools: async (integration) =>
      (
        await api<ExecutorTool[]>(`/tools${integration ? `?integration=${encodeURIComponent(integration)}` : ""}`)
      ).filter((t) => t.integration !== ADMIN_INTEGRATION),
    async call(toolPath, args) {
      const path = JSON.stringify(toolPath.split("."));
      const code = `let call = tools; for (const p of ${path}) call = call[p]; return await call(${JSON.stringify(args ?? {})});`;
      return toResult(await api("/executions", { method: "POST", body: JSON.stringify({ code }) }));
    },
    async addAccount(integration, name, redirectUri) {
      const found = (await api<Integration[]>("/integrations")).find((i) => i.slug === integration);
      const method = found?.authMethods?.find((m) => m.kind === "oauth" && m.oauth);
      if (!method?.oauth)
        return { error: `${found?.name ?? integration} doesn't sign in with OAuth; add it in Executor.` };
      const client = (await api<OAuthClient[]>("/oauth/clients")).find(
        (c) => c.grant === "authorization_code" && c.authorizationUrl === method.oauth?.authorizationUrl,
      );
      if (!client) return { error: `No OAuth app for ${found?.name ?? integration} yet; add one in Executor.` };
      const started = await api<{ status: string; authorizationUrl?: string }>("/oauth/start", {
        method: "POST",
        body: JSON.stringify({
          client: client.slug,
          clientOwner: client.owner,
          owner: "org",
          name,
          integration,
          template: method.template,
          redirectUri,
        }),
      });
      return started.authorizationUrl ? { url: started.authorizationUrl } : { connected: true };
    },
    async completeAccount(state, code) {
      try {
        const done = await api<{ integration: string; name: string; identityLabel: string | null }>("/oauth/complete", {
          method: "POST",
          body: JSON.stringify({ state, code }),
        });
        return { integration: done.integration, name: done.name, identity: done.identityLabel };
      } catch (error) {
        return { error: error instanceof Error ? error.message : String(error) };
      }
    },
    async resume(executionId, action) {
      return toResult(
        await api(`/executions/${encodeURIComponent(executionId)}/resume`, {
          method: "POST",
          body: JSON.stringify({ action }),
        }),
      );
    },
  };
}
