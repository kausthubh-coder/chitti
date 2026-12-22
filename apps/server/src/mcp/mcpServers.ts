import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import type { McpLink, McpResult, McpServer, SaveMcpRequest } from "@chitti/core/protocol";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport, StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { FetchLike, Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import {
  CallToolResultSchema,
  ErrorCode,
  McpError,
  type Tool,
  ToolListChangedNotificationSchema,
} from "@modelcontextprotocol/sdk/types.js";
import type { CallResult } from "../connections/accounts.ts";
import type { KeySource } from "../logins/encryptedFile.ts";
import { failureText, lastWords, mcpIdFor, mcpTool, resultText, sameTarget } from "./mcp.logic.ts";
import { type McpSignIn, mcpSignIn } from "./mcpSignIn.ts";
import { type McpSecrets, mcpStore, type SavedServer } from "./mcpStore.ts";

const LINK_ANSWER_MS = 20_000;
const COMMAND_ANSWER_MS = 90_000;
const CALL_QUIET_MS = 2 * 60_000;
const CALL_TOTAL_MS = 10 * 60_000;
const IDLE_MS = 10 * 60_000;
const SIGN_IN_MS = 10 * 60_000;
const MOST_REDIRECTS = 5;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const MOST_SERVERS = 40;
const MOST_TOOLS = 400;
const TOOL_PATHS = [
  "/opt/homebrew/bin",
  "/usr/local/bin",
  join(homedir(), ".bun", "bin"),
  join(homedir(), ".local", "bin"),
];
const SIGN_IN_AGAIN = "It needs you to sign in again.";
const OWN_CLIENT =
  "Its sign-in needs a client ID you make on its site. Make an OAuth client there, then add its ID and secret here.";

type Live = { client: Client; tools: Map<string, Tool>; idle?: ReturnType<typeof setTimeout>; calls: number };
type LinkTransport = Transport & { finishAuth(code: string): Promise<void> };
type Attempt = { id: string; revision: string; transport: LinkTransport; expiresAt: number };

export type McpServers = ReturnType<typeof createMcpServers>;

export class McpUnavailable extends Error {
  constructor(
    readonly status: McpServer["status"],
    message: string,
  ) {
    super(message);
  }
}

export function createMcpServers(options: {
  home: string;
  key: KeySource;
  changed: () => void;
  connected: (id: string, card: string) => void;
}) {
  const { home, key, changed, connected } = options;
  const store = mcpStore(home, key);
  const live = new Map<string, Live>();
  const opening = new Map<string, Promise<Live>>();
  const attempts = new Map<string, Attempt>();
  let closed = false;

  const shown = ({ revision: _, card: _card, ...server }: SavedServer): McpServer => server;

  function setStatus(id: string, revision: string, patch: Partial<SavedServer>) {
    if (store.get(id)?.revision !== revision) return;
    store.update(id, { ...patch, checkedAt: Date.now() });
    changed();
  }

  async function shut(id: string) {
    const open = live.get(id);
    live.delete(id);
    clearTimeout(open?.idle);
    await open?.client.close().catch(() => {});
  }

  function rest(id: string, open: Live) {
    clearTimeout(open.idle);
    open.idle = setTimeout(() => {
      if (!open.calls && live.get(id) === open) void shut(id);
    }, IDLE_MS);
    open.idle.unref?.();
  }

  function fetchWithHeaders(url: string, values: McpSecrets["values"]): FetchLike {
    const { origin } = new URL(url);
    return async (input, init) => {
      let target = new URL(String(input));
      let request: RequestInit = { ...init };
      for (let hops = 0; hops <= MOST_REDIRECTS; hops++) {
        const headers = new Headers(request.headers);
        if (target.origin === origin)
          for (const [name, value] of Object.entries(values)) if (!headers.has(name)) headers.set(name, value);
        const response = await fetch(target, { ...request, headers, redirect: "manual" });
        const location = response.headers.get("location");
        if (!REDIRECTS.has(response.status) || !location) return response;
        await response.body?.cancel();
        const next = new URL(location, target);
        const method = request.method ?? "GET";
        const carries = method !== "GET" || headers.has("authorization") || target.origin === origin;
        if (next.origin !== target.origin && carries)
          throw new McpUnavailable("failing", `${target.host} sends Chitti on to ${next.host}. Use that link instead.`);
        if (response.status < 307 && method !== "GET") request = { ...request, method: "GET", body: undefined };
        target = next;
      }
      throw new McpUnavailable("failing", `${target.host} keeps sending Chitti in circles. Check the link.`);
    };
  }

  function linkTransport(url: string, saved: McpSecrets, authProvider: McpSignIn | undefined): LinkTransport {
    const settings = { fetch: fetchWithHeaders(url, saved.values), ...(authProvider ? { authProvider } : {}) };
    return /\/sse\/?$/.test(new URL(url).pathname)
      ? new SSEClientTransport(new URL(url), settings)
      : new StreamableHTTPClientTransport(new URL(url), settings);
  }

  function commandTransport(server: SavedServer, link: Extract<McpLink, { type: "command" }>, saved: McpSecrets) {
    const cwd = join(home, "mcp", server.id);
    mkdirSync(cwd, { recursive: true, mode: 0o700 });
    const base = getDefaultEnvironment();
    const PATH = [base.PATH, ...(process.platform === "darwin" ? TOOL_PATHS : [])].filter(Boolean).join(delimiter);
    return new StdioClientTransport({
      command: link.command,
      args: link.args,
      cwd,
      env: { ...base, PATH, ...saved.values },
      stderr: "pipe",
    });
  }

  async function listTools(client: Client, timeout: number) {
    const tools = new Map<string, Tool>();
    let cursor: string | undefined;
    do {
      const page = await client.listTools(cursor ? { cursor } : {}, { timeout });
      for (const tool of page.tools) if (tools.size < MOST_TOOLS) tools.set(tool.name, tool);
      cursor = tools.size < MOST_TOOLS ? page.nextCursor : undefined;
    } while (cursor);
    return tools;
  }

  async function start(id: string, origin: string | null): Promise<{ open: Live } | { url: string }> {
    const server = store.get(id);
    if (!server) throw new McpUnavailable("failing", "That server was removed.");
    const { link, revision } = server;
    const saved = await store.secrets(id);
    const redirect = origin ? `${origin}${MCP_CALLBACK}` : saved.redirect;
    const usesKey = Object.keys(saved.values).length > 0 && !server.oauthClientId && !saved.tokens;
    const state = origin ? crypto.randomUUID() : null;
    const signIn = link.type === "url" && redirect && !usesKey ? mcpSignIn(store, server, redirect, state) : undefined;
    const timeout = link.type === "url" ? LINK_ANSWER_MS : COMMAND_ANSWER_MS;
    let said = "";
    const transport =
      link.type === "url" ? linkTransport(link.url, saved, signIn) : commandTransport(server, link, saved);
    if (transport instanceof StdioClientTransport)
      transport.stderr?.on("data", (chunk) => {
        said = (said + chunk).slice(-8000);
      });
    const client = new Client({ name: "Chitti", version: "1" });
    try {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const tooLong = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new McpError(ErrorCode.RequestTimeout, "Timed out")), timeout);
      });
      const tools = await Promise.race([
        client.connect(transport, { timeout }).then(() => listTools(client, timeout)),
        tooLong,
      ]).finally(() => clearTimeout(timer));
      const open: Live = { client, tools, calls: 0 };
      if (closed || store.get(id)?.revision !== revision)
        throw new McpUnavailable("failing", "The server's settings changed.");
      client.onclose = () => {
        if (live.get(id) === open) live.delete(id);
        clearTimeout(open.idle);
      };
      client.setNotificationHandler(ToolListChangedNotificationSchema, async () => {
        open.tools = await listTools(client, timeout);
        setStatus(id, revision, { tools: [...open.tools.values()].map(mcpTool) });
      });
      live.set(id, open);
      rest(id, open);
      const { card } = store.get(id) ?? {};
      setStatus(id, revision, {
        status: "working",
        problem: null,
        tools: [...tools.values()].map(mcpTool),
        card: undefined,
      });
      if (card) connected(id, card);
      return { open };
    } catch (error) {
      if (error instanceof UnauthorizedError && signIn?.authorizationUrl && state) {
        const now = Date.now();
        for (const [other, { id: owner, expiresAt }] of attempts)
          if (expiresAt <= now || owner === id) attempts.delete(other);
        attempts.set(state, { id, revision, transport: transport as LinkTransport, expiresAt: now + SIGN_IN_MS });
        setStatus(id, revision, { status: "signin", problem: null });
        return { url: signIn.authorizationUrl.href };
      }
      await client.close().catch(() => {});
      const failure = whyFailed(error, server, signIn, lastWords(said, Object.values(saved.values)), saved);
      setStatus(id, revision, { status: failure.status, problem: failure.message });
      throw failure;
    }
  }

  function whyFailed(
    error: unknown,
    { link }: SavedServer,
    signIn: McpSignIn | undefined,
    said: string | undefined,
    saved: McpSecrets,
  ): McpUnavailable {
    if (error instanceof McpUnavailable) return error;
    if (error instanceof UnauthorizedError || (saved.tokens && signIn?.offered() && isRefusal(error)))
      return new McpUnavailable("signin", SIGN_IN_AGAIN);
    if (signIn?.asksOwnClient()) return new McpUnavailable("needs-client", OWN_CLIENT);
    const code =
      signIn && !signIn.offered() && cameFromSignIn(error) ? 401 : (error as { code?: string | number }).code;
    return new McpUnavailable(
      "failing",
      failureText(
        link,
        {
          code,
          message: error instanceof Error ? error.message : String(error),
          said,
          timedOut: code === ErrorCode.RequestTimeout || (error as Error).name === "TimeoutError",
        },
        Object.keys(saved.values),
      ),
    );
  }

  function openServer(id: string): Promise<Live> {
    const open = live.get(id);
    if (open) return Promise.resolve(open);
    const now = opening.get(id);
    if (now) return now;
    const started = start(id, null)
      .then((result) => {
        if ("open" in result) return result.open;
        throw new McpUnavailable("signin", SIGN_IN_AGAIN);
      })
      .finally(() => opening.delete(id));
    opening.set(id, started);
    return started;
  }

  async function connect(id: string, origin: string): Promise<McpResult> {
    await shut(id);
    const before = store.get(id);
    if (!before) return { error: "That server is no longer here." };
    store.update(id, { status: "connecting", problem: null });
    changed();
    const url = await start(id, origin).then(
      (result) => ("url" in result ? result.url : undefined),
      () => undefined,
    );
    const server = store.get(id);
    return server ? { server: shown(server), ...(url ? { url } : {}) } : { error: "That server is no longer here." };
  }

  return {
    list: () => store.all().map(shown),
    get(id: string) {
      const server = store.get(id);
      return server ? shown(server) : null;
    },

    async save(request: SaveMcpRequest, origin: string): Promise<McpResult> {
      const { name, link, secrets, oauthClient, card } = request;
      const editing = request.id ?? store.all().find((server) => card && server.card === card)?.id;
      const before = editing ? store.get(editing) : undefined;
      if (editing && !before) return { error: "That server is no longer here." };
      if (!editing && store.all().length >= MOST_SERVERS) return { error: "Remove a server you don't use first." };
      const names = secrets.map((secret) => secret.name.toLowerCase());
      if (new Set(names).size !== names.length) return { error: "Two of those have the same name." };
      const id =
        before?.id ??
        mcpIdFor(
          name,
          store.all().map((server) => server.id),
        );
      const kept = await store.secrets(id);
      const moved = Boolean(before && !sameTarget(before.link, link));
      const missing = secrets.find(({ name, value }) => value === null && (moved || !(name in kept.values)));
      if (missing)
        return {
          error: moved ? `The address changed, so enter ${missing.name} again.` : `Enter a value for ${missing.name}.`,
        };
      const sameClient = !moved && (before?.oauthClientId ?? null) === (oauthClient?.id ?? null);
      const clientSecret = oauthClient?.secret ?? (sameClient ? kept.clientSecret : undefined);
      await shut(id);
      const revision = crypto.randomUUID();
      store.put({
        id,
        name,
        link,
        secrets: secrets.map((secret) => secret.name),
        oauthClientId: oauthClient?.id ?? null,
        status: "connecting",
        problem: null,
        tools: moved ? [] : (before?.tools ?? []),
        checkedAt: before?.checkedAt ?? null,
        revision,
        ...(card ? { card } : {}),
      });
      await store.setSecrets(id, () => ({
        values: Object.fromEntries(secrets.map(({ name, value }) => [name, value ?? kept.values[name]!])),
        ...(clientSecret ? { clientSecret } : {}),
        ...(sameClient && !oauthClient?.secret
          ? { client: kept.client, redirect: kept.redirect, tokens: kept.tokens }
          : {}),
      }));
      return connect(id, origin);
    },

    connect,

    async finishSignIn(state: string | null, code: string | null, refused: string | null) {
      const attempt = state ? attempts.get(state) : undefined;
      if (state) attempts.delete(state);
      const server = attempt && store.get(attempt.id);
      if (!attempt || !server || attempt.expiresAt <= Date.now() || server.revision !== attempt.revision)
        return { problem: "This sign-in link has expired. Start again from Chitti." };
      const { id, name } = server;
      try {
        if (refused || !code) throw new McpUnavailable("signin", "The sign-in wasn't finished.");
        await attempt.transport.finishAuth(code).catch(() => {
          throw new McpUnavailable("signin", "The sign-in didn't go through.");
        });
        await openServer(id);
        return { id, name, problem: null };
      } catch (error) {
        const failure = error instanceof McpUnavailable ? error : new McpUnavailable("failing", "It didn't connect.");
        setStatus(id, attempt.revision, { status: failure.status, problem: failure.message });
        return { id, name, problem: failure.message };
      } finally {
        await attempt.transport.close().catch(() => {});
      }
    },

    async remove(id: string) {
      await shut(id);
      await store.drop(id);
      changed();
    },

    async ready(id: string): Promise<{ id: string; address: string }> {
      const { revision, link } = store.get(id) ?? {};
      await openServer(id);
      return { id: `${id}#${revision}`, address: link?.type === "url" ? link.url : (link?.command ?? id) };
    },

    async tool(id: string, name: string) {
      const found = (await openServer(id)).tools.get(name);
      return found ? { description: mcpTool(found).about, schema: found.inputSchema as Record<string, unknown> } : null;
    },

    readOnly: (id: string, name: string) => store.get(id)?.tools.find((tool) => tool.name === name)?.changes === false,

    async call(
      id: string,
      name: string,
      args: Record<string, unknown>,
      signal: AbortSignal | undefined,
      beforeDispatch: () => void,
    ): Promise<CallResult> {
      for (let again = false; ; again = true) {
        const open = await openServer(id);
        if (!open.tools.has(name))
          return { text: `There's no tool called ${name}. Check account_tools.`, isError: true };
        if (!again) beforeDispatch();
        open.calls++;
        clearTimeout(open.idle);
        try {
          const result = await open.client.request(
            { method: "tools/call", params: { name, arguments: args } },
            CallToolResultSchema,
            {
              signal,
              timeout: CALL_QUIET_MS,
              maxTotalTimeout: CALL_TOTAL_MS,
              resetTimeoutOnProgress: true,
              onprogress: () => {},
            },
          );
          return {
            text: resultText(result),
            isError: result.isError === true,
            structuredResult: result.structuredContent,
          };
        } catch (error) {
          if (signal?.aborted) throw signal.reason;
          const revision = store.get(id)?.revision;
          if (error instanceof UnauthorizedError) {
            await shut(id);
            if (revision) setStatus(id, revision, { status: "signin", problem: SIGN_IN_AGAIN });
            return { text: SIGN_IN_AGAIN, isError: true, providerError: { code: "connection_rejected" } };
          }
          if (error instanceof StreamableHTTPError && error.code === 404 && !again) {
            await shut(id);
            continue;
          }
          if (error instanceof McpError && !UNSURE.has(error.code))
            return { text: `The server refused the call: ${error.message.slice(0, 1500)}`, isError: true };
          throw new Error("The server didn't confirm the result. Check what happened before trying again.");
        } finally {
          open.calls--;
          if (live.get(id) === open) rest(id, open);
        }
      }
    },

    async close() {
      closed = true;
      await Promise.all([...live.keys()].map(shut));
    },
  };
}

export const MCP_CALLBACK = "/api/connections/mcp-callback";
const UNSURE = new Set<number>([ErrorCode.RequestTimeout, ErrorCode.ConnectionClosed]);

const isRefusal = (error: unknown) =>
  error instanceof StreamableHTTPError ? error.code === 401 || error.code === 403 : cameFromSignIn(error);

const cameFromSignIn = (error: unknown) =>
  error instanceof Error &&
  ("errorCode" in error || /auth server|OAuth|client registration|HTTP \d+: Invalid/i.test(error.message));
