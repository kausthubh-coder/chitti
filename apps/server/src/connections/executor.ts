import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

export type AuthMethod = {
  kind: string;
  template: string;
  oauth?: { authorizationUrl?: string; discoveryUrl?: string } | null;
};
export type Integration = { slug: string; name: string; description: string; kind: string; authMethods?: AuthMethod[] };
type OAuthClient = { owner: "org" | "user"; slug: string; grant: string; authorizationUrl: string };
export type OAuthProbe = {
  issuer?: string | null;
  authorizationUrl: string;
  tokenUrl: string;
  resource?: string | null;
  scopesSupported?: string[];
  registrationEndpoint?: string | null;
  tokenEndpointAuthMethodsSupported?: string[];
};
export type ServerAuth = "oauth" | "token";
export type AddAccountResult = { url: string } | { connected: true } | { error: string };
export type CompleteAccountResult = { integration: string; name: string; identity: string | null } | { error: string };
export type Connection = {
  owner: string;
  name: string;
  integration: string;
  identityLabel: string | null;
  lastHealth: HealthVerdict | null;
};
export type HealthVerdict = { status: string; checkedAt?: number; httpStatus?: number; reason?: string };
export type ServerSignIn = { name: string; signIn: ServerAuth } | null;
export type ExecutorTool = { address: string; integration: string; name: string; description: string | null };
export type CallResult =
  | {
      status: "completed";
      text: string;
      isError: boolean;
      executionId: null;
      providerError?: ProviderError;
      structuredResult?: unknown;
    }
  | { status: "paused"; text: string; isError: false; executionId: string | null; approval: string | null };

const ProviderError = z.object({ code: z.string().optional(), status: z.number().optional() });
const ProviderFailure = z.object({
  ok: z.literal(false),
  error: ProviderError.catch({}),
});
const SlackFailure = z.object({
  ok: z.literal(true),
  data: z.object({ ok: z.literal(false), error: z.string().optional() }),
});
type ProviderError = z.infer<typeof ProviderError>;

const Confirmation = z.object({
  kind: z.literal("form"),
  message: z.string().trim().min(1),
  requestedSchema: z.record(z.string(), z.unknown()).optional(),
});

type ExecutionResponse = {
  status: "completed" | "paused";
  text: string;
  isError?: boolean;
  structured?: { executionId?: string; interaction?: unknown; result?: unknown };
};

export interface Executor {
  readonly consoleUrl: string | null;
  integrations(): Promise<Integration[]>;
  connections(): Promise<Connection[]>;
  tools(integration?: string): Promise<ExecutorTool[]>;
  call(path: string, args: unknown): Promise<CallResult>;
  probe(url: string): Promise<OAuthProbe | null>;
  addServer(slug: string, name: string, url: string, auth: ServerAuth): Promise<void>;
  addAccount(integration: string, name: string, redirectUri: string): Promise<AddAccountResult>;
  addToken(integration: string, name: string, token: string): Promise<AddAccountResult>;
  completeAccount(state: string, code: string): Promise<CompleteAccountResult>;
  resume(executionId: string, action: "accept" | "decline", integration: string): Promise<CallResult>;
  removeAccount(integration: string, name: string): Promise<void>;
  removeServer(slug: string): Promise<void>;
  checkHealth(integration: string, name: string, ifStaleMs: number): Promise<HealthVerdict>;
  probeServer(url: string): Promise<ServerSignIn>;
  replaceToken(integration: string, name: string, token: string): Promise<AddAccountResult>;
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
  const api = async <T>(path: string, init: RequestInit = {}, gone?: string): Promise<T> => {
    const res = await fetch(`${base.replace(/\/$/, "")}/api${path}`, {
      ...init,
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json", ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) {
      if (res.status === 410 && gone) throw new Error(gone);
      const body = (await res.json().catch(() => null)) as { message?: unknown } | null;
      throw new Error(typeof body?.message === "string" ? body.message : `Executor answered ${res.status} for ${path}`);
    }
    return (await res.json()) as T;
  };
  const toResult = (r: ExecutionResponse, integration: string): CallResult => {
    if (r.status === "paused") {
      const interaction = Confirmation.safeParse(r.structured?.interaction);
      return {
        status: "paused",
        text: r.text,
        isError: false,
        executionId: r.structured?.executionId ?? null,
        approval:
          interaction.success && !Object.keys(interaction.data.requestedSchema ?? {}).length
            ? interaction.data.message
            : null,
      };
    }
    const failure = ProviderFailure.safeParse(r.structured?.result);
    const slack = /\bslack\b/i.test(integration) ? SlackFailure.safeParse(r.structured?.result) : null;
    const providerError = failure.success
      ? failure.data.error
      : slack?.success
        ? { code: slack.data.data.error }
        : null;
    return {
      status: "completed",
      text: r.text,
      isError: Boolean(r.isError || providerError),
      executionId: null,
      structuredResult: r.structured?.result,
      ...(providerError ? { providerError } : {}),
    };
  };
  const probe = (url: string) =>
    api<OAuthProbe>("/oauth/probe", { method: "POST", body: JSON.stringify({ url }) }).catch(() => null);
  return {
    consoleUrl,
    integrations: async () => (await api<Integration[]>("/integrations")).filter((i) => i.slug !== ADMIN_INTEGRATION),
    connections: () => api<Connection[]>("/connections"),
    tools: async (integration) =>
      (
        await api<ExecutorTool[]>(`/tools${integration ? `?integration=${encodeURIComponent(integration)}` : ""}`)
      ).filter((t) => t.integration !== ADMIN_INTEGRATION),
    async call(toolPath, args) {
      const path = toolPath.split(".");
      const code = `let call = tools; for (const p of ${JSON.stringify(path)}) call = call[p]; return await call(${JSON.stringify(args ?? {})});`;
      return toResult(await api("/executions", { method: "POST", body: JSON.stringify({ code }) }), path[0] ?? "");
    },
    probe,
    async addServer(slug, name, url, auth) {
      await api("/mcp/servers", {
        method: "POST",
        body: JSON.stringify({
          transport: "remote",
          name,
          endpoint: url,
          slug,
          ...(auth === "oauth"
            ? { authenticationTemplate: [{ kind: "oauth2" }] }
            : { auth: { kind: "header", headerName: "Authorization", prefix: "Bearer " } }),
        }),
      });
    },
    async addAccount(integration, name, redirectUri) {
      const found = (await api<Integration[]>("/integrations")).find((i) => i.slug === integration);
      const label = found?.name ?? integration;
      const method = found?.authMethods?.find((m) => m.kind === "oauth" && m.oauth);
      if (!method?.oauth) return { error: `${label} doesn't sign in with OAuth; add it in Executor.` };
      const discoveryUrl = method.oauth.discoveryUrl;
      let client: Pick<OAuthClient, "slug" | "owner"> | undefined;
      if (discoveryUrl) {
        const discovered = await probe(discoveryUrl);
        if (!discovered?.registrationEndpoint)
          return { error: `${label} needs an app registered with it before anyone can sign in; add it in Executor.` };
        const registered = await api<{ client: string }>("/oauth/clients/register-dynamic", {
          method: "POST",
          body: JSON.stringify({
            owner: "org",
            slug: `${integration}-chitti`,
            issuer: discovered.issuer ?? null,
            registrationEndpoint: discovered.registrationEndpoint,
            authorizationUrl: discovered.authorizationUrl,
            tokenUrl: discovered.tokenUrl,
            resource: discovered.resource ?? null,
            scopes: discovered.scopesSupported ?? [],
            tokenEndpointAuthMethodsSupported: discovered.tokenEndpointAuthMethodsSupported,
            clientName: "Chitti",
            redirectUri,
            originIntegration: integration,
          }),
        });
        client = { owner: "org", slug: registered.client };
      } else
        client = (await api<OAuthClient[]>("/oauth/clients")).find(
          (c) => c.grant === "authorization_code" && c.authorizationUrl === method.oauth?.authorizationUrl,
        );
      if (!client) return { error: `No OAuth app for ${label} yet; add one in Executor.` };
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
    async addToken(integration, name, token) {
      const found = (await api<Integration[]>("/integrations")).find((i) => i.slug === integration);
      const method = found?.authMethods?.find((m) => m.kind === "apikey");
      if (!method) return { error: `${found?.name ?? integration} doesn't take a token; add it in Executor.` };
      const made = await api<Connection>("/connections", {
        method: "POST",
        body: JSON.stringify({ owner: "org", name, integration, template: method.template, value: token }),
      });
      if (made.lastHealth && made.lastHealth.status !== "healthy") {
        await api(`/connections/org/${encodeURIComponent(integration)}/${encodeURIComponent(name)}`, {
          method: "DELETE",
        });
        return { error: `${found?.name ?? integration} didn't accept that token. Check it and paste it again.` };
      }
      return { connected: true };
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
    async resume(executionId, action, integration) {
      return toResult(
        await api(
          `/executions/${encodeURIComponent(executionId)}/resume`,
          { method: "POST", body: JSON.stringify({ action }) },
          "Executor's approval expired. Ask Kausthubh to try again.",
        ),
        integration,
      );
    },
  };
}
