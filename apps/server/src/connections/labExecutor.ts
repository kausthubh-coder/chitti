import { parseToolAddress } from "./catalog.logic.ts";
import {
  ADMIN_INTEGRATION,
  type AddAccountResult,
  type AuthMethod,
  type CallResult,
  type Connection,
  type Executor,
  type HealthVerdict,
  type Integration,
} from "./executor.ts";

const EXPIRED_AT = Date.parse("2026-12-06T00:00:00Z");
const SEED_CHECKED_AT = Date.parse("2026-12-07T00:00:00Z");
const DEFAULT_METHODS = ["list_items", "create_item", "publish_item", "delete_item"];

function httpsUrl(value: string): URL | null {
  const url = URL.parse(value);
  return url?.protocol === "https:" ? url : null;
}

export function labExecutor(now = Date.now): Executor {
  const integrations = new Map<string, { integration: Integration; methods: string[] }>();
  const accounts = new Map<string, Connection>();
  const pending = new Map<string, { integration: string; name: string }>();
  let nextState = 0;

  function register(slug: string, name: string, kind: string, auth: AuthMethod, methods = DEFAULT_METHODS) {
    integrations.set(slug, { integration: { slug, name, kind, description: "", authMethods: [auth] }, methods });
  }

  function saveAccount(integration: string, name: string, identityLabel: string, lastHealth: HealthVerdict) {
    accounts.set(`${integration}.${name}`, { owner: "org", name, integration, identityLabel, lastHealth });
  }

  const authorizationUrl = "https://google.example/authorize";
  const googleAuth: AuthMethod = { kind: "oauth", template: "google", oauth: { authorizationUrl } };
  register("gmail", "Gmail", "openapi", googleAuth, [
    "gmail.users.messages.list",
    "gmail.users.drafts.create",
    "gmail.users.messages.send",
    "gmail.users.messages.delete",
  ]);
  register("googlecalendar", "Google Calendar", "openapi", googleAuth, [
    "calendar.events.list",
    "calendar.events.insert",
    "calendar.events.delete",
  ]);
  register("googledrive", "Google Drive", "openapi", googleAuth, [
    "drive.files.list",
    "drive.files.create",
    "drive.permissions.create",
    "drive.files.delete",
  ]);
  register("github", "GitHub", "mcp", { kind: "apikey", template: "github" }, [
    "list_issues",
    "create_issue",
    "add_issue_comment",
  ]);
  register(
    "posthog",
    "PostHog",
    "mcp",
    { kind: "oauth", template: "posthog", oauth: { authorizationUrl: "https://posthog.example/authorize" } },
    ["list_dashboards", "create_dashboard", "delete_dashboard"],
  );
  register(
    "convex",
    "Convex",
    "mcp",
    { kind: "oauth", template: "convex", oauth: { authorizationUrl: "https://convex.example/authorize" } },
    ["list_tables", "read_documents", "run_function"],
  );

  const healthy = { status: "healthy", checkedAt: SEED_CHECKED_AT };
  const expired = { status: "expired", checkedAt: EXPIRED_AT };
  saveAccount("gmail", "personal", "kausthubh@example.com", healthy);
  saveAccount("gmail", "school", "k@school.example.edu", expired);
  saveAccount("googlecalendar", "kausthubh", "kausthubh@example.com", expired);
  saveAccount("googledrive", "kausthubh", "kausthubh@example.com", healthy);
  saveAccount("github", "main", "kausthubh", healthy);
  saveAccount("posthog", "main", "Lab account", { status: "degraded", checkedAt: SEED_CHECKED_AT, httpStatus: 503 });
  saveAccount("convex", "main", "Lab account", healthy);

  function saveToken(integration: string, name: string, token: string): AddAccountResult {
    if (token.includes("bad")) return { error: "This lab server didn't accept that token." };
    if (!integrations.get(integration)?.integration.authMethods?.some((method) => method.kind === "apikey"))
      return { error: "This lab server doesn't take a token." };
    saveAccount(integration, name, "Lab account", { status: "healthy", checkedAt: now() });
    return { connected: true };
  }

  const completed: CallResult = {
    status: "completed",
    text: '{"ok":true,"lab":true}',
    isError: false,
    executionId: null,
  };

  return {
    consoleUrl: null,
    async integrations() {
      return structuredClone(
        [...integrations.values()]
          .map(({ integration }) => integration)
          .filter(({ slug }) => slug !== ADMIN_INTEGRATION),
      );
    },
    async connections() {
      return structuredClone([...accounts.values()]);
    },
    async tools(integration) {
      return [...accounts.values()]
        .filter(
          (account) =>
            account.integration !== ADMIN_INTEGRATION && (!integration || account.integration === integration),
        )
        .flatMap((account) =>
          (integrations.get(account.integration)?.methods ?? []).map((method) => ({
            address: `tools.${account.integration}.${account.owner}.${account.name}.${method}`,
            integration: account.integration,
            name: method,
            description: null,
          })),
        );
    },
    async call(path) {
      const address = parseToolAddress(path.startsWith("tools.") ? path : `tools.${path}`);
      const account = address && accounts.get(`${address.integration}.${address.account}`);
      if (!account) return { ...completed, text: '{"ok":false,"error":"Account not found"}', isError: true };
      if (account.lastHealth?.status === "expired")
        return {
          ...completed,
          text: '{"ok":false,"error":"Sign in again"}',
          isError: true,
          providerError: { code: "oauth_reauth_required" },
        };
      if (account.lastHealth?.httpStatus === 503)
        return {
          ...completed,
          text: '{"ok":false,"error":"Service unavailable"}',
          isError: true,
          providerError: { status: 503 },
        };
      return { ...completed };
    },
    async resume() {
      return { ...completed };
    },
    async probe(value) {
      const url = httpsUrl(value);
      if (!url || url.hostname.includes("token")) return null;
      return {
        issuer: url.origin,
        authorizationUrl: `${url.origin}/authorize`,
        tokenUrl: `${url.origin}/token`,
        registrationEndpoint: `${url.origin}/register`,
      };
    },
    async probeServer(value) {
      const url = httpsUrl(value);
      if (!url) return null;
      const site = url.hostname.split(".").at(-2) || url.hostname;
      const name = site
        .split("-")
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(" ");
      return { name, signIn: url.hostname.includes("token") ? "token" : "oauth" };
    },
    async addServer(slug, name, url, auth) {
      const method: AuthMethod =
        auth === "oauth"
          ? { kind: "oauth", template: slug, oauth: { discoveryUrl: url } }
          : { kind: "apikey", template: slug };
      register(slug, name, "mcp", method);
    },
    async addToken(integration, name, token) {
      return saveToken(integration, name, token);
    },
    async replaceToken(integration, name, token) {
      return saveToken(integration, name, token);
    },
    async addAccount(integration, name, redirectUri) {
      if (!integrations.get(integration)?.integration.authMethods?.some((method) => method.kind === "oauth"))
        return { error: "This lab server doesn't use OAuth." };
      const url = new URL(redirectUri);
      const state = `lab-${++nextState}`;
      pending.set(state, { integration, name });
      url.searchParams.set("state", state);
      url.searchParams.set("code", "lab");
      return { url: url.href };
    },
    async completeAccount(state) {
      const account = pending.get(state);
      if (!account) return { error: "This lab sign-in has expired. Start again from Connections." };
      pending.delete(state);
      const identity = accounts.get(`${account.integration}.${account.name}`)?.identityLabel ?? "Lab account";
      saveAccount(account.integration, account.name, identity, { status: "healthy", checkedAt: now() });
      return { ...account, identity };
    },
    async checkHealth(integration, name) {
      return structuredClone(
        accounts.get(`${integration}.${name}`)?.lastHealth ?? { status: "unknown", checkedAt: now() },
      );
    },
    async removeAccount(integration, name) {
      accounts.delete(`${integration}.${name}`);
      for (const [state, account] of pending)
        if (account.integration === integration && account.name === name) pending.delete(state);
    },
    async removeServer(slug) {
      integrations.delete(slug);
      for (const [key, account] of accounts) if (account.integration === slug) accounts.delete(key);
      for (const [state, account] of pending) if (account.integration === slug) pending.delete(state);
    },
  };
}
