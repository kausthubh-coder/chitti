import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

export type AuthMethod = {
  kind: string;
  template: string;
  oauth?: { authorizationUrl?: string; discoveryUrl?: string } | null;
};
export type Integration = {
  slug: string;
  name: string;
  description: string;
  kind: string;
  authMethods?: AuthMethod[];
  displayUrl?: string;
};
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
const rejectedToken = "That token didn't work. Check it and paste it again.";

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
      signal: init.signal ?? AbortSignal.timeout(60_000),
    });
    if (!res.ok) {
      if (res.status === 410 && gone) throw new Error(gone);
      throw new Error(`Executor answered ${res.status} for ${path}`);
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
  const integrations = async () =>
    (await api<Integration[]>("/integrations")).filter((i) => i.slug !== ADMIN_INTEGRATION);
  const accountPath = (integration: string, name: string) =>
    `/connections/org/${encodeURIComponent(integration)}/${encodeURIComponent(name)}`;
  const serverPath = (slug: string) => `/mcp/servers/${encodeURIComponent(slug)}`;
  const removeAccount = async (integration: string, name: string) => {
    await api(accountPath(integration, name), { method: "DELETE" });
  };
  async function tokenTemplate(integration: string) {
    const found = (await integrations()).find((i) => i.slug === integration);
    const method = found?.authMethods?.find((m) => m.kind === "apikey" || m.kind === "header");
    if (method) return method.template;
    if (found?.kind === "mcp" && found.slug === "cloudflare") {
      await api(`${serverPath(integration)}/auth`, {
        method: "POST",
        body: JSON.stringify({
          authenticationTemplate: [
            {
              type: "apiKey",
              slug: "header",
              headers: { Authorization: ["Bearer ", { type: "variable", name: "token" }] },
            },
          ],
        }),
      });
      return "header";
    }
    return null;
  }
  async function createToken(integration: string, name: string, template: string, token: string) {
    return api<Connection>("/connections", {
      method: "POST",
      body: JSON.stringify({ owner: "org", name, integration, template, value: token }),
    });
  }
  return {
    consoleUrl,
    integrations,
    connections: () => api<Connection[]>("/connections?owner=org"),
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
    async probeServer(url) {
      const result = await api<{ name: string; serverName: string | null; supportsDynamicRegistration: boolean }>(
        "/mcp/probe",
        { method: "POST", body: JSON.stringify({ endpoint: url }) },
      ).catch(() => null);
      return result
        ? { name: result.serverName || result.name, signIn: result.supportsDynamicRegistration ? "oauth" : "token" }
        : null;
    },
    removeAccount,
    async removeServer(slug) {
      await api(serverPath(slug), { method: "DELETE" });
    },
    checkHealth: (integration, name, ifStaleMs) =>
      api<HealthVerdict>(`${accountPath(integration, name)}/health?ifStaleMs=${ifStaleMs}`, {
        method: "POST",
        signal: AbortSignal.timeout(5_000),
      }),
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
      if (!method?.oauth)
        return { error: `${label} doesn't support browser sign-in. Add it with a token in Connections.` };
      const discoveryUrl = method.oauth.discoveryUrl;
      let client: Pick<OAuthClient, "slug" | "owner"> | undefined;
      if (discoveryUrl) {
        const discovered = await probe(discoveryUrl);
        if (!discovered?.registrationEndpoint)
          return { error: "That server doesn't let apps sign in on their own. Add it with a token in Connections." };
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
      if (!client) return { error: `Browser sign-in for ${label} isn't available on this Mac yet.` };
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
      try {
        const template = await tokenTemplate(integration);
        if (!template) return { error: "This app doesn't accept a token. Use browser sign-in in Connections." };
        const made = await createToken(integration, name, template, token);
        if (made.lastHealth && made.lastHealth.status !== "healthy") {
          await removeAccount(integration, name);
          return { error: rejectedToken };
        }
        return { connected: true };
      } catch {
        return { error: "Chitti couldn't connect with that token. Check it and try again." };
      }
    },
    async replaceToken(integration, name, token) {
      let template: string | null;
      try {
        template = await tokenTemplate(integration);
        if (!template) return { error: "This app doesn't accept a token. Use browser sign-in in Connections." };
        const verdict = await api<HealthVerdict>("/connections/validate", {
          method: "POST",
          body: JSON.stringify({ owner: "org", integration, template, value: token }),
        });
        if (verdict.status !== "healthy") return { error: rejectedToken };
      } catch {
        return { error: "Chitti couldn't check that token. Try again." };
      }
      try {
        await removeAccount(integration, name);
      } catch {
        return { error: "Chitti couldn't remove the previous token. Try reconnecting again." };
      }
      try {
        const made = await createToken(integration, name, template, token);
        if (made.lastHealth && made.lastHealth.status !== "healthy")
          return { error: "Chitti saved the new token, but the service didn't accept it. Reconnect to try again." };
        return { connected: true };
      } catch {
        return { error: "Chitti couldn't save the new token. If the account is gone, add it again in Connections." };
      }
    },
    async completeAccount(state, code) {
      try {
        const done = await api<{ integration: string; name: string; identityLabel: string | null }>("/oauth/complete", {
          method: "POST",
          body: JSON.stringify({ state, code }),
        });
        return { integration: done.integration, name: done.name, identity: done.identityLabel };
      } catch {
        return { error: "Chitti couldn't finish signing in. Try again from Connections." };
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
