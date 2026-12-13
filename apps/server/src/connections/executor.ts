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

const HealthResponse = z.object({
  status: z.enum(["healthy", "expired", "misconfigured", "degraded", "unknown"]).catch("unknown"),
  checkedAt: z.number().optional().catch(undefined),
  httpStatus: z.number().int().min(100).max(599).optional().catch(undefined),
});

function safeHealth(value: unknown): HealthVerdict {
  const health = HealthResponse.parse(value);
  return health.status === "healthy" || health.status === "unknown"
    ? health
    : { ...health, reason: "The provider could not complete the check." };
}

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
  call(path: string, args: unknown, signal?: AbortSignal): Promise<CallResult>;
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
const replacementPrefix = "chittiReplacement";
const replacementDescription = "Chitti account: ";
type StoredConnection = Connection & { description?: string | null };

function accountAlias(account: StoredConnection): string {
  return account.name.startsWith(replacementPrefix) && account.description?.startsWith(replacementDescription)
    ? account.description.slice(replacementDescription.length)
    : account.name;
}

function accountOrder(a: StoredConnection, b: StoredConnection): number {
  return Number(a.name !== accountAlias(a)) - Number(b.name !== accountAlias(b)) || a.name.localeCompare(b.name);
}

export function executorFromSecrets(secretsDir: string): Executor | null {
  const env = readEnvFile(join(secretsDir, "executor.env"));
  const base = env.EXECUTOR_LOCAL_URL ?? env.EXECUTOR_URL;
  if (!base || !env.EXECUTOR_API_KEY) return null;
  return httpExecutor(base, env.EXECUTOR_API_KEY, env.EXECUTOR_URL ?? null);
}

export function httpExecutor(base: string, key: string, consoleUrl: string | null, timeoutMs = 60_000): Executor {
  const api = async <T>(path: string, init: RequestInit = {}, gone?: string): Promise<T> => {
    const res = await fetch(`${base.replace(/\/$/, "")}/api${path}`, {
      ...init,
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json", ...(init.headers ?? {}) },
      signal: init.signal ?? AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      if (res.status === 410 && gone) throw new Error(gone);
      throw new Error(`Executor answered ${res.status} for ${path}`);
    }
    return (await res.json().catch(() => {
      throw new Error(`Executor returned an unreadable response for ${path}`);
    })) as T;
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
  async function execute(
    path: string,
    body: { code: string } | { action: string },
    integration: string,
    gone?: string,
  ) {
    const timeout = AbortSignal.timeout(timeoutMs);
    try {
      const response = await api<ExecutionResponse>(
        path,
        { method: "POST", body: JSON.stringify(body), signal: timeout },
        gone,
      );
      return toResult(response, integration);
    } catch (error) {
      if (timeout.aborted)
        throw new Error("Executor timed out after the request was sent. Check what happened before trying again.");
      throw error;
    }
  }

  const probe = (url: string) =>
    api<OAuthProbe>("/oauth/probe", { method: "POST", body: JSON.stringify({ url }) }).catch(() => null);
  const integrations = async () =>
    (await api<Integration[]>("/integrations")).filter((i) => i.slug !== ADMIN_INTEGRATION);
  const accountPath = (integration: string, name: string) =>
    `/connections/org/${encodeURIComponent(integration)}/${encodeURIComponent(name)}`;
  const serverPath = (slug: string) => `/mcp/servers/${encodeURIComponent(slug)}`;
  const storedAccounts = (signal?: AbortSignal) => api<StoredConnection[]>("/connections?owner=org", { signal });
  const accountVersions = async (integration: string, alias: string, signal?: AbortSignal) =>
    (await storedAccounts(signal))
      .filter((c) => c.owner === "org" && c.integration === integration && accountAlias(c) === alias)
      .sort(accountOrder);
  const removeStoredAccount = async (integration: string, name: string) => {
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
  async function createToken(integration: string, name: string, template: string, token: string, description?: string) {
    const account = await api<Connection>("/connections", {
      method: "POST",
      body: JSON.stringify({ owner: "org", name, integration, template, value: token, description }),
    });
    return account.lastHealth ? safeHealth(account.lastHealth) : null;
  }
  return {
    consoleUrl,
    integrations,
    async connections() {
      const active = new Map<string, Connection>();
      for (const account of (await storedAccounts()).sort(accountOrder)) {
        const { owner, integration, identityLabel, lastHealth } = account;
        const name = accountAlias(account);
        const key = `${owner}/${integration}/${name}`;
        if (!active.has(key))
          active.set(key, {
            owner,
            integration,
            identityLabel,
            name,
            lastHealth: lastHealth ? safeHealth(lastHealth) : null,
          });
      }
      return [...active.values()];
    },
    async tools(integration) {
      const tools = (
        await api<ExecutorTool[]>(`/tools${integration ? `?integration=${encodeURIComponent(integration)}` : ""}`)
      ).filter((t) => t.integration !== ADMIN_INTEGRATION);
      if (!tools.some((tool) => tool.address.split(".")[3]?.startsWith(replacementPrefix))) return tools;
      const accounts = (await storedAccounts()).sort(accountOrder);
      return tools.flatMap((tool) => {
        const path = tool.address.split(".");
        if (path[2] !== "org" || !path[3]?.startsWith(replacementPrefix)) return [tool];
        const account = accounts.find(
          (c) => c.owner === "org" && c.integration === tool.integration && c.name === path[3],
        );
        if (!account) return [];
        path[3] = accountAlias(account);
        const active = accounts.find(
          (c) => c.owner === "org" && c.integration === tool.integration && accountAlias(c) === path[3],
        );
        return active === account ? [{ ...tool, address: path.join(".") }] : [];
      });
    },
    async call(toolPath, args, signal) {
      const path = toolPath.split(".");
      const [integration, owner, name] = path;
      if (owner === "org" && integration && name) {
        if (name.startsWith(replacementPrefix)) throw new Error("Use the account name from account_tools.");
        const timeout = AbortSignal.timeout(timeoutMs);
        const lookup = signal ? AbortSignal.any([signal, timeout]) : timeout;
        const versions = await accountVersions(integration, name, lookup).catch(() => []);
        signal?.throwIfAborted();
        if (timeout.aborted) throw new Error("Executor took too long to look up the account. The action didn't run.");
        if (versions[0]) path[2] = versions[0].name;
      }
      const code = `let call = tools; for (const p of ${JSON.stringify(path)}) call = call[p]; return await call(${JSON.stringify(args ?? {})});`;
      signal?.throwIfAborted();
      return execute("/executions", { code }, path[0] ?? "");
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
    async removeAccount(integration, name) {
      const [active, ...staged] = await accountVersions(integration, name);
      for (const account of staged) await removeStoredAccount(integration, account.name);
      if (active) await removeStoredAccount(integration, active.name);
    },
    async removeServer(slug) {
      await api(serverPath(slug), { method: "DELETE" });
    },
    async checkHealth(integration, name, ifStaleMs) {
      const [active] = await accountVersions(integration, name);
      return safeHealth(
        await api(`${accountPath(integration, active?.name ?? name)}/health?ifStaleMs=${ifStaleMs}`, {
          method: "POST",
          signal: AbortSignal.timeout(5_000),
        }),
      );
    },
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
        const health = await createToken(integration, name, template, token);
        if (health && health.status !== "healthy") {
          await removeStoredAccount(integration, name);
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
        const verdict = safeHealth(
          await api("/connections/validate", {
            method: "POST",
            body: JSON.stringify({ owner: "org", integration, template, value: token }),
          }),
        );
        if (verdict.status !== "healthy") return { error: rejectedToken };
      } catch {
        return { error: "Chitti couldn't check that token. Try again." };
      }
      try {
        const [active, ...staged] = await accountVersions(integration, name);
        if (!active) return { error: "That account is gone. Add it again from Connections." };
        for (const account of staged) await removeStoredAccount(integration, account.name);
        const sequence = Number(active.name.slice(replacementPrefix.length, replacementPrefix.length + 8)) || 0;
        const replacement = `${replacementPrefix}${String(sequence + 1).padStart(8, "0")}${crypto.randomUUID().replaceAll("-", "")}`;
        try {
          const health = await createToken(
            integration,
            replacement,
            template,
            token,
            `${replacementDescription}${name}`,
          );
          if (health && health.status !== "healthy") {
            await removeStoredAccount(integration, replacement);
            return { error: rejectedToken };
          }
        } catch {
          await removeStoredAccount(integration, replacement).catch(() => {});
          return { error: "Chitti couldn't save the new token. Try reconnecting again." };
        }
        await removeStoredAccount(integration, active.name);
        return { connected: true };
      } catch {
        return { error: "Chitti couldn't finish replacing the token. Try reconnecting again." };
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
      return execute(
        `/executions/${encodeURIComponent(executionId)}/resume`,
        { action },
        integration,
        "Executor's approval expired. Ask Kausthubh to try again.",
      );
    },
  };
}
