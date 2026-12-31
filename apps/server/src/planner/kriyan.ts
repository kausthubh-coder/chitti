import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";

export const KRIYAN_MCP = "https://kriyan.app/mcp";

export type Kriyan = { call<T>(op: string, input?: Record<string, unknown>): Promise<T> };

export class KriyanError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

export const NOT_CONNECTED =
  "Chitti isn't connected to kriyan yet. Call planner_connect so Kausthubh can sign in to kriyan once.";
export const SIGNED_OUT =
  "Chitti was connected to kriyan, but kriyan ended the sign-in. Call planner_connect so Kausthubh can sign in again.";
const NO_ANSWER =
  "Chitti is connected to kriyan, but kriyan didn't answer. Try again later. Signing in again won't help.";

type Saved = {
  clients: Record<string, string>;
  token: { clientId: string; access: string; refresh: string | null; expiresAt: number } | null;
};

type Discovery = { resource: string; authorize: string; token: string; register: string };

const b64url = (buf: Buffer) => buf.toString("base64url");

export function kriyanAuth(opts: { file: string; mcp?: string; fetcher?: typeof fetch }) {
  const mcp = opts.mcp ?? KRIYAN_MCP;
  const fetcher = opts.fetcher ?? fetch;
  const pending = new Map<string, { verifier: string; redirect: string; clientId: string; at: number }>();
  let found: Discovery | null = null;

  const load = (): Saved =>
    existsSync(opts.file) ? (JSON.parse(readFileSync(opts.file, "utf8")) as Saved) : { clients: {}, token: null };
  const save = (saved: Saved) => {
    writeFileSync(opts.file, JSON.stringify(saved), { mode: 0o600 });
    chmodSync(opts.file, 0o600);
  };

  async function json<T>(url: string, init?: RequestInit): Promise<T> {
    const res = await fetcher(url, { ...init, signal: AbortSignal.timeout(20_000) });
    const body = (await res.json().catch(() => null)) as T & { error?: string; error_description?: string };
    if (!res.ok || !body || body.error)
      throw new KriyanError(body?.error_description ?? body?.error ?? `${url} answered ${res.status}`, body?.error);
    return body;
  }

  async function discover(): Promise<Discovery> {
    if (found) return found;
    const origin = new URL(mcp).origin;
    const resource = await json<{ resource: string; authorization_servers: string[] }>(
      `${origin}/.well-known/oauth-protected-resource${new URL(mcp).pathname}`,
    );
    const server = await json<{
      authorization_endpoint: string;
      token_endpoint: string;
      registration_endpoint: string;
    }>(`${resource.authorization_servers[0]!.replace(/\/$/, "")}/.well-known/oauth-authorization-server`);
    found = {
      resource: resource.resource,
      authorize: server.authorization_endpoint,
      token: server.token_endpoint,
      register: server.registration_endpoint,
    };
    return found;
  }

  async function exchange(params: Record<string, string>) {
    const d = await discover();
    return json<{ access_token: string; refresh_token?: string; expires_in?: number }>(d.token, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ ...params, resource: d.resource }),
    });
  }

  function keep(clientId: string, got: { access_token: string; refresh_token?: string; expires_in?: number }) {
    const saved = load();
    saved.token = {
      clientId,
      access: got.access_token,
      refresh: got.refresh_token ?? saved.token?.refresh ?? null,
      expiresAt: Date.now() + (got.expires_in ?? 3600) * 1000,
    };
    save(saved);
  }

  return {
    connected: () => Boolean(load().token),
    async connectUrl(redirect: string) {
      const d = await discover();
      const saved = load();
      let clientId = saved.clients[redirect];
      if (!clientId) {
        const client = await json<{ client_id: string }>(d.register, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            client_name: "Chitti",
            redirect_uris: [redirect],
            grant_types: ["authorization_code", "refresh_token"],
            response_types: ["code"],
            token_endpoint_auth_method: "none",
          }),
        });
        clientId = client.client_id;
        save({ ...saved, clients: { ...saved.clients, [redirect]: clientId } });
      }
      const verifier = b64url(randomBytes(32));
      const state = b64url(randomBytes(16));
      pending.set(state, { verifier, redirect, clientId, at: Date.now() });
      const url = new URL(d.authorize);
      url.search = new URLSearchParams({
        response_type: "code",
        client_id: clientId,
        redirect_uri: redirect,
        scope: "profile email offline_access",
        code_challenge: b64url(createHash("sha256").update(verifier).digest()),
        code_challenge_method: "S256",
        state,
        resource: d.resource,
      }).toString();
      return url.toString();
    },
    async complete(state: string | null, code: string | null, error: string | null): Promise<string | null> {
      const started = state ? pending.get(state) : undefined;
      if (state) pending.delete(state);
      if (error) return `kriyan said: ${error}`;
      if (!started || !code || Date.now() - started.at > 30 * 60_000)
        return "That sign-in link is old. Start again from the card in Chitti.";
      try {
        keep(
          started.clientId,
          await exchange({
            grant_type: "authorization_code",
            code,
            redirect_uri: started.redirect,
            client_id: started.clientId,
            code_verifier: started.verifier,
          }),
        );
        return null;
      } catch (e) {
        return e instanceof Error ? e.message : String(e);
      }
    },
    async token(): Promise<string | null> {
      const t = load().token;
      if (!t) return null;
      if (t.expiresAt - 60_000 > Date.now()) return t.access;
      if (!t.refresh) throw new KriyanError(SIGNED_OUT);
      try {
        keep(
          t.clientId,
          await exchange({ grant_type: "refresh_token", refresh_token: t.refresh, client_id: t.clientId }),
        );
        return load().token!.access;
      } catch (error) {
        const refused = error instanceof KriyanError && error.code === "invalid_grant";
        throw new KriyanError(refused ? SIGNED_OUT : NO_ANSWER);
      }
    },
  };
}

export type KriyanAuth = ReturnType<typeof kriyanAuth>;

type RpcReply = {
  id?: number;
  result?: { isError?: boolean; structuredContent?: unknown; content?: { text?: string }[] };
  error?: { message: string };
};

function readReply(text: string, contentType: string, id: number): RpcReply | null {
  const bodies = contentType.includes("text/event-stream")
    ? text
        .split("\n")
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trim())
    : [text];
  for (const body of bodies) {
    try {
      const parsed = JSON.parse(body) as RpcReply;
      if (parsed.id === id) return parsed;
    } catch {}
  }
  return null;
}

export function kriyanMcp(
  token: () => Promise<string | null>,
  mcp = KRIYAN_MCP,
  fetcher: typeof fetch = fetch,
): Kriyan {
  let n = 0;
  async function rpc(method: string, params: unknown, auth: string) {
    const id = ++n;
    const res = await fetcher(mcp, {
      method: "POST",
      headers: {
        authorization: `Bearer ${auth}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-06-18",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      signal: AbortSignal.timeout(30_000),
    });
    if (res.status === 401) throw new KriyanError(SIGNED_OUT);
    const reply = readReply(await res.text(), res.headers.get("content-type") ?? "", id);
    if (!reply) throw new KriyanError(`kriyan answered ${res.status} without a result`);
    if (reply.error) throw new KriyanError(reply.error.message);
    return reply.result;
  }
  return {
    async call<T>(op: string, input: Record<string, unknown> = {}) {
      const auth = await token();
      if (!auth) throw new KriyanError(NOT_CONNECTED);
      const call = () => rpc("tools/call", { name: op, arguments: input }, auth);
      const result = await call().catch(async (error: unknown) => {
        if (!(error instanceof KriyanError) || !/initiali[sz]/i.test(error.message)) throw error;
        await rpc(
          "initialize",
          { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "chitti", version: "0.1.0" } },
          auth,
        );
        return call();
      });
      const text = result?.content?.map((c) => c.text ?? "").join("") ?? "";
      if (result?.isError) throw new KriyanError(text || `kriyan refused ${op}`);
      return (result?.structuredContent ?? JSON.parse(text)) as T;
    },
  };
}
