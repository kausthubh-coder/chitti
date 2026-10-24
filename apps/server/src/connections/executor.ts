import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type Integration = { slug: string; name: string; description: string; kind: string };
export type Connection = {
  owner: string;
  name: string;
  integration: string;
  identityLabel: string | null;
  expiresAt: number | null;
};
export type ExecutorTool = { address: string; integration: string; name: string; description: string | null };
export type CallResult = { status: "completed" | "paused"; text: string; isError: boolean; executionId: string | null };

export interface Executor {
  readonly consoleUrl: string | null;
  integrations(): Promise<Integration[]>;
  connections(): Promise<Connection[]>;
  tools(integration?: string): Promise<ExecutorTool[]>;
  call(address: string, args: unknown): Promise<CallResult>;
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
    async call(address, args) {
      const path = JSON.stringify(address.split("."));
      const code = `let call = tools; for (const p of ${path}) call = call[p]; return await call(${JSON.stringify(args ?? {})});`;
      return toResult(await api("/executions", { method: "POST", body: JSON.stringify({ code }) }));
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
