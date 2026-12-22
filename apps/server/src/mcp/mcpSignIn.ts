import type { OAuthClientProvider, OAuthDiscoveryState } from "@modelcontextprotocol/sdk/client/auth.js";
import type { McpStore, SavedServer } from "./mcpStore.ts";

export type McpSignIn = OAuthClientProvider & {
  authorizationUrl: URL | null;
  offered: () => boolean;
  asksOwnClient: () => boolean;
};

export function mcpSignIn(store: McpStore, server: SavedServer, redirect: string, state: string | null): McpSignIn {
  const { id, revision, oauthClientId } = server;
  let verifier = "";
  let discovery: OAuthDiscoveryState | undefined;
  let registered = false;
  let wantsClient = false;
  const change: McpStore["setSecrets"] = async (target, next) => {
    if (store.get(target)?.revision === revision) await store.setSecrets(target, next);
  };
  return {
    authorizationUrl: null,
    offered: () => Boolean(discovery?.authorizationServerMetadata),
    asksOwnClient: () => Boolean(discovery?.authorizationServerMetadata) && wantsClient && !registered,
    redirectUrl: redirect,
    clientMetadata: {
      client_name: "Chitti",
      redirect_uris: [redirect],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    ...(state ? { state: () => state } : {}),
    async clientInformation() {
      const saved = await store.secrets(id);
      if (oauthClientId) {
        if (saved.client?.client_id === oauthClientId) return saved.client;
        return { client_id: oauthClientId, ...(saved.clientSecret ? { client_secret: saved.clientSecret } : {}) };
      }
      const client = saved.redirect === redirect ? saved.client : undefined;
      registered = Boolean(client);
      wantsClient = !client;
      return client;
    },
    async saveClientInformation(client) {
      registered = true;
      await change(id, (now) => ({ ...now, client, redirect }));
    },
    tokens: async () => (await store.secrets(id)).tokens,
    saveTokens: (tokens) => change(id, (now) => ({ ...now, tokens })),
    async redirectToAuthorization(url) {
      if (url.protocol !== "https:" && !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname))
        throw new Error("The sign-in page isn't on https.");
      this.authorizationUrl = url;
    },
    saveCodeVerifier(value) {
      verifier = value;
    },
    codeVerifier: () => verifier,
    saveDiscoveryState(value) {
      discovery = value;
    },
    discoveryState: () => discovery,
    invalidateCredentials: (scope) =>
      change(id, (now) => ({
        ...now,
        ...(scope === "all" || scope === "client" ? { client: undefined } : {}),
        ...(scope === "all" || scope === "tokens" ? { tokens: undefined } : {}),
      })),
  };
}
