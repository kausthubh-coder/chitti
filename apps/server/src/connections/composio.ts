import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import {
  type Accounts,
  type AccountTool,
  AliasAlreadyUsed,
  type CallResult,
  type Connection,
  callerMistake,
  ResultUnconfirmed,
} from "./accounts.ts";
import { parseToolAddress, toolkitTool } from "./apps.logic.ts";

const ToolSchema = z.object({
  tool_slug: z.string().optional(),
  toolkit: z.string().optional(),
  description: z.string().optional(),
  input_schema: z.record(z.string(), z.unknown()).optional(),
});
const ToolSchemas = z.object({ tool_schemas: z.record(z.string(), ToolSchema).default({}) });
const SearchResult = ToolSchemas.extend({
  results: z
    .array(
      z.object({
        primary_tool_slugs: z.array(z.string()).optional(),
        related_tool_slugs: z.array(z.string()).optional(),
      }),
    )
    .default([]),
});
const ToolCall = z.object({
  successful: z.boolean(),
  data: z.unknown().optional(),
  data_preview: z.unknown().optional(),
  error: z.unknown().optional(),
});
const RpcReply = z.object({
  id: z.number(),
  result: z
    .object({ isError: z.boolean().optional(), content: z.array(z.object({ text: z.string().optional() })) })
    .optional(),
});
const ManagedAccount = z.object({
  id: z.string(),
  alias: z.string().nullish(),
  status: z.string(),
  user_info: z
    .object({ email: z.string().nullish(), login: z.string().nullish(), name: z.string().nullish() })
    .nullish(),
});
const Managed = z.object({
  results: z.record(
    z.string(),
    z.object({
      accounts: z.array(ManagedAccount).optional(),
      status: z.string().optional(),
      successful: z.boolean().optional(),
      success: z.boolean().optional(),
      redirect_url: z.string().optional(),
      account_id: z.string().optional(),
      connected_account_id: z.string().optional(),
      message: z.string().optional(),
      error: z.unknown().optional(),
    }),
  ),
});
const Execution = z.object({
  results: z.array(z.object({ response: ToolCall })),
  remote_file_info: z
    .object({ file_path: z.string().regex(/^\/mnt\/files\/[\w/-]+\.json$/) })
    .optional()
    .catch(undefined),
});
const Output = z.object({ stdout: z.string() });
const FILE_PART = 30_000;
const MOST_PARTS = 20;

class ComposioFailed extends Error {}

function whyUnconfirmed(error: unknown): string {
  if (error instanceof ComposioFailed) return error.message;
  return error instanceof Error && error.name === "TimeoutError" ? "it took too long" : "the connection dropped";
}

export function composioFromSecrets(secretsDir: string): Accounts | null {
  let env: string;
  try {
    env = readFileSync(join(secretsDir, "composio.env"), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  const entries = Object.fromEntries(
    [...env.matchAll(/^([A-Z0-9_]+)=(.*)$/gm)].map(([, key, value]) => [
      key,
      value?.trim().replace(/^["']|["']$/g, ""),
    ]),
  );
  if (!entries.COMPOSIO_CONSUMER_KEY) return null;
  return httpComposio(entries.COMPOSIO_MCP_URL ?? "https://connect.composio.dev/mcp", entries.COMPOSIO_CONSUMER_KEY);
}

export function httpComposio(url: string, key: string, fetcher: typeof fetch = fetch, timeoutMs = 60_000): Accounts {
  let nextId = 0;
  const observed = new Map<string, { status: string; checkedAt: number }>();

  async function rpc(name: string, args: object, signal?: AbortSignal): Promise<z.infer<typeof ToolCall>> {
    const id = ++nextId;
    const timeout = AbortSignal.timeout(timeoutMs);
    const response = await fetcher(url, {
      method: "POST",
      redirect: "error",
      headers: {
        "x-consumer-api-key": key,
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!response.ok) throw new ComposioFailed(`HTTP ${response.status}`);
    const body = await response.text();
    const messages =
      response.headers.get("content-type")?.includes("text/event-stream") || body.startsWith("data:")
        ? body
            .split(/\r?\n/)
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).trim())
        : [body];
    for (const message of messages) {
      try {
        const parsed = RpcReply.safeParse(JSON.parse(message));
        if (!parsed.success || parsed.data.id !== id || parsed.data.result?.isError) continue;
        const payload = parsed.data.result?.content[0]?.text;
        if (payload) return ToolCall.parse(JSON.parse(payload));
      } catch {
        break;
      }
    }
    throw new ComposioFailed("an unreadable answer");
  }

  async function savedReply(path: string, signal?: AbortSignal): Promise<unknown> {
    let packed = "";
    for (let part = 0; part < MOST_PARTS; part++) {
      const { data } = await rpc(
        "COMPOSIO_REMOTE_BASH_TOOL",
        { command: `gzip -nc ${path} | base64 -w0 | tail -c +${packed.length + 1} | head -c ${FILE_PART}` },
        signal,
      );
      const { stdout } = Output.parse(data);
      packed += stdout;
      if (stdout.length < FILE_PART) break;
    }
    const saved = JSON.parse(new TextDecoder().decode(Bun.gunzipSync(Buffer.from(packed, "base64"))));
    return Execution.parse(saved).results[0]?.response.data;
  }

  async function manage(toolkits: object[], allowAliasConflict = false) {
    const response = await rpc("COMPOSIO_MANAGE_CONNECTIONS", { toolkits });
    if (allowAliasConflict && !response.successful && aliasConflict(response.error)) throw new AliasAlreadyUsed();
    if (!response.successful) throw new Error("Composio couldn't manage the connection.");
    return Managed.parse(response.data).results;
  }

  async function connections(names: readonly string[], signal?: AbortSignal): Promise<Connection[]> {
    if (!names.length) return [];
    const response = await rpc(
      "COMPOSIO_MANAGE_CONNECTIONS",
      {
        toolkits: names.map((name) => ({ name, action: "list" })),
      },
      signal,
    );
    if (!response.successful) throw new Error("Composio couldn't list the connections.");
    const results = Managed.parse(response.data).results;
    return names.flatMap((name) => {
      const result = results[name];
      if (names.length > 1 && result?.error && unknownToolkit(result.error)) return [];
      if (!result?.accounts || result.error) throw new Error("Composio couldn't list the connections.");
      return result.accounts.map((account) => {
        const status = account.status.toLowerCase();
        const previous = observed.get(account.id);
        const checkedAt = previous?.status === status ? previous.checkedAt : Date.now();
        observed.set(account.id, { status, checkedAt });
        const info = account.user_info;
        return {
          id: account.id,
          integration: name,
          name: account.alias || account.id,
          identityLabel: info?.email || info?.login || info?.name || null,
          lastHealth: { status, checkedAt },
        };
      });
    });
  }

  function tool(integration: string, slug: string, schema?: z.infer<typeof ToolSchema>): AccountTool | null {
    if (!toolkitTool(integration, slug) || (schema?.toolkit && schema.toolkit.toLowerCase() !== integration))
      return null;
    return { integration, slug, description: schema?.description ?? "", schema: schema?.input_schema };
  }

  return {
    connections,
    async tools(integration, what) {
      const response = await rpc("COMPOSIO_SEARCH_TOOLS", {
        queries: [
          {
            use_case: `Use only the ${integration} toolkit to ${what || "find its usual tools for reading, searching, and editing"}`,
          },
        ],
        session: { generate_id: true },
        search_strategy: "tool_search",
      });
      if (!response.successful) throw new Error("Composio couldn't search for tools.");
      const data = SearchResult.parse(response.data);
      const slugs = new Set(
        data.results.flatMap((result) => [...(result.primary_tool_slugs ?? []), ...(result.related_tool_slugs ?? [])]),
      );
      return [...slugs].flatMap((slug) => tool(integration, slug, data.tool_schemas[slug]) ?? []);
    },
    async schema(integration, slug) {
      if (!toolkitTool(integration, slug)) return null;
      const response = await rpc("COMPOSIO_GET_TOOL_SCHEMAS", { tool_slugs: [slug] });
      if (!response.successful) throw new Error("Composio couldn't get the tool schema.");
      const schema = ToolSchemas.parse(response.data).tool_schemas[slug];
      return schema ? tool(integration, slug, schema) : null;
    },
    async call(path, args, signal, beforeDispatch) {
      const address = parseToolAddress(path);
      if (!address) throw new Error("Invalid connected account tool address.");
      const listed = (await connections([address.integration], signal)).filter(({ name }) => name === address.account);
      signal?.throwIfAborted();
      const active = listed.filter(({ lastHealth }) => lastHealth.status === "active");
      if (active.length !== 1) {
        const code = active.length
          ? "ambiguous_account"
          : !listed.length
            ? "not_connected"
            : listed.some(({ lastHealth }) => lastHealth.status === "failed")
              ? "connection_failed"
              : "connection_rejected";
        return { isError: true, text: "Chitti couldn't select an active account.", providerError: { code } };
      }
      const account = active[0]!;
      beforeDispatch?.(account);
      let response: z.infer<typeof ToolCall>;
      try {
        response = await rpc("COMPOSIO_MULTI_EXECUTE_TOOL", {
          tools: [{ tool_slug: address.method, arguments: args, account: account.id }],
          sync_response_to_workbench: false,
        });
      } catch (error) {
        throw new ResultUnconfirmed(whyUnconfirmed(error));
      }
      const execution = Execution.safeParse(response.data);
      const result = execution.success ? (execution.data.results[0]?.response ?? response) : response;
      if (result.successful && execution.success && execution.data.results.length === 1) {
        const file = execution.data.remote_file_info?.file_path;
        const partial = result.data === undefined && result.data_preview !== undefined;
        const data = partial && file ? await savedReply(file, signal).catch(() => undefined) : result.data;
        if (partial && data === undefined)
          return {
            text: `Only part of this result arrived. Ask for fewer items to see the rest.\n${JSON.stringify(result.data_preview)}`,
            isError: false,
          };
        if (address.integration === "slack" && data && typeof data === "object" && "ok" in data && data.ok === false)
          return failedCall({ successful: false, data, error: "error" in data ? data.error : null });
        return { text: JSON.stringify(data ?? null), isError: false, structuredResult: data };
      }
      return failedCall(result);
    },
    async addAccount(integration, name) {
      const entry = (await manage([{ name: integration, action: "add", alias: name }], true))[integration];
      const redirect = URL.parse(entry?.redirect_url ?? "");
      if (!redirect && aliasConflict(entry?.error ?? entry?.message)) throw new AliasAlreadyUsed();
      if (redirect?.protocol !== "https:" || redirect.username || redirect.password || entry?.error)
        throw new Error("Composio didn't return a sign-in link.");
      return { url: redirect.href, id: entry?.account_id ?? entry?.connected_account_id };
    },
    async renameAccount(integration, id, name) {
      const entry = (await manage([{ name: integration, action: "rename", account_id: id, alias: name }]))[integration];
      if (!entry || entry.error || entry.success === false || entry.successful === false || entry.status === "failed")
        throw new Error("Composio couldn't rename the account.");
    },
    async removeAccount(integration, id) {
      const entry = (await manage([{ name: integration, action: "remove", account_id: id }]))[integration];
      if (!entry || entry.error || entry.success === false || entry.successful === false || entry.status === "failed")
        throw new Error("Composio couldn't remove the account.");
      observed.delete(id);
    },
  };
}

function unknownToolkit(error: unknown): boolean {
  const text = typeof error === "string" ? error : JSON.stringify(error ?? "");
  return /toolkit/i.test(text) && /not found|unknown|invalid|does(?:n't| not) exist|unsupported/i.test(text);
}

function aliasConflict(error: unknown): boolean {
  const text = typeof error === "string" ? error : JSON.stringify(error ?? "");
  return /\balias\b/i.test(text) && /already|duplicate|taken|unique|conflict/i.test(text);
}

function failedCall(result: z.infer<typeof ToolCall>): CallResult {
  const error = typeof result.error === "string" ? result.error : JSON.stringify(result.error ?? "");
  const reported = z.object({ status_code: z.number().int() }).safeParse(result.data);
  const status =
    (reported.success ? reported.data.status_code : undefined) ||
    Number(error.match(/(?:status(?:_code)?["']?\s*[:=]?\s*|\bHTTP\s+)([45]\d\d)/i)?.[1]) ||
    undefined;
  const code = /oauth_reauth_required|connection_rejected|invalid_grant|(?:token|connection).{0,25}expired/i.test(error)
    ? "oauth_reauth_required"
    : status === 429 || /rate.limit/i.test(error)
      ? "rate_limited"
      : undefined;
  return {
    text: callerMistake(status)
      ? `The tool rejected the arguments: ${error.slice(0, 1_500)}`
      : "Composio couldn't complete the call.",
    isError: true,
    providerError: { status, code, conflict: /already[ _]+exists/i.test(error) },
  };
}
