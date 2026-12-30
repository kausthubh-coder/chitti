import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CHAT_ORIGIN, type RunOrigin } from "@chitti/core/protocol";
import { z } from "zod";
import { hideKeys } from "../logins/serviceKeys.logic.ts";
import type { GuardRequest } from "../screen/screenTools.ts";
import { type Caller, endWaits, newCaller, toolRun } from "./runContext.ts";

export type ToolRole = "manager" | "worker" | "thread";

export const THREAD_CALLER = "t3:";

export type ToolCall = { tool: string; input: unknown };

export type ToolContext = {
  botId: string;
  signal: AbortSignal;
  origin?: RunOrigin;
  call?: ToolCall;
  approval?: string;
};

export type ToolResult = string | { text: string; jpeg: string };

export type Tool<S extends z.ZodType = z.ZodType, R extends ToolResult = string> = {
  name: string;
  description: string;
  input: S;
  managerOnly?: boolean;
  forThreads?: boolean;
  loaded?: boolean | ((botId: string) => boolean);
  available?: (botId: string) => boolean;
  run(args: z.infer<S>, ctx: ToolContext): Promise<R>;
};

export const defineTool = <S extends z.ZodType, R extends ToolResult = string>(tool: Tool<S, R>): Tool<z.ZodType, R> =>
  tool as unknown as Tool<z.ZodType, R>;

type RpcMessage = { jsonrpc?: string; id?: number | string | null; method?: string; params?: Record<string, unknown> };

const withoutKeys = (result: ToolResult): ToolResult =>
  typeof result === "string" ? hideKeys(result) : { ...result, text: hideKeys(result.text) };

export type ToolGateway = ReturnType<typeof createToolGateway>;

export function createToolGateway(
  baseUrl: string,
  tools: Tool<z.ZodType, ToolResult>[],
  threadToken: string | null = null,
  threadToolListMetadata?: () => Record<string, unknown> | undefined,
  screenGuard?: (botId: string, request: GuardRequest, signal: AbortSignal, origin: RunOrigin) => Promise<Response>,
  originOf: (botId: string, worker?: string) => RunOrigin = () => CHAT_ORIGIN,
  sawResult: (botId: string, tool: string, text: string) => void = () => {},
  refusal: (botId: string, worker?: string) => Promise<string | null> = async () => null,
) {
  const byName = new Map(tools.map((t) => [t.name, t]));
  const tokens = new Map<string, Caller & { botId: string; role: ToolRole; worker?: string }>();
  const primaryWorker = new Map<string, string>();
  const tokenOf = new Map<string, string>();
  const offers = (t: Tool<z.ZodType, ToolResult>, botId: string, role: ToolRole) =>
    (role === "thread" ? t.forThreads === true : !t.forThreads && (role === "manager" || !t.managerOnly)) &&
    (t.available?.(botId) ?? true);

  const isLoaded = ({ loaded }: Tool<z.ZodType, ToolResult>, botId: string) =>
    typeof loaded === "function" ? loaded(botId) : loaded === true;

  function endpoint(botId: string, role: ToolRole = "manager", worker?: string) {
    if (role === "worker") {
      if (worker && !primaryWorker.has(botId)) primaryWorker.set(botId, worker);
      worker ??= primaryWorker.get(botId);
    }
    const key = JSON.stringify([role, botId, worker]);
    let token = tokenOf.get(key);
    if (!token) {
      token = randomBytes(24).toString("hex");
      tokenOf.set(key, token);
      tokens.set(token, { botId, role, worker, ...newCaller() });
    }
    const caller = tokens.get(token);
    return {
      url: `${baseUrl}/mcp`,
      token,
      agent: worker ?? role,
      endWaits: (reason: string | null) => void (caller && endWaits(caller, reason)),
    };
  }

  async function answer(
    message: RpcMessage,
    botId: string,
    role: ToolRole,
    signal: AbortSignal,
    origin: RunOrigin,
    worker?: string,
  ): Promise<unknown> {
    switch (message.method) {
      case "initialize":
        return {
          protocolVersion: String(message.params?.protocolVersion ?? "2025-06-18"),
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "chitti", version: "0.1.0" },
          instructions:
            role === "thread"
              ? "Chitti runs Kausthubh's bots. Ask his CTO bot to do things in the services his projects use (databases, hosting, DNS, analytics, auth, payments, dashboards) instead of asking him."
              : "Chitti's tools: ask Kausthubh questions and approvals, search earlier work, sign in to sites, and use his accounts, calls, phone, planner and T3 Code.",
        };
      case "ping":
        return {};
      case "tools/list": {
        const metadata = role === "thread" ? threadToolListMetadata?.() : undefined;
        return {
          ...(metadata ? { _meta: metadata } : {}),
          tools: tools
            .filter((t) => offers(t, botId, role))
            .map((t) => ({
              name: t.name,
              description: t.description,
              ...(role === "thread" ? {} : { _meta: { "anthropic/alwaysLoad": isLoaded(t, botId) } }),
              inputSchema: z.toJSONSchema(t.input, { target: "draft-7" }),
            })),
        };
      }
      case "tools/call": {
        const name = String(message.params?.name ?? "");
        const tool = byName.get(name);
        if (!tool || !offers(tool, botId, role))
          return { content: [{ type: "text", text: `No tool named ${name}.` }], isError: true };
        const parsed = tool.input.safeParse(message.params?.arguments ?? {});
        if (!parsed.success)
          return {
            content: [{ type: "text", text: `Bad arguments: ${z.prettifyError(parsed.error)}` }],
            isError: true,
          };
        const refused = await refusal(botId, worker);
        if (refused) return { content: [{ type: "text", text: refused }], isError: true };
        try {
          const result = withoutKeys(
            await tool.run(parsed.data, { botId, signal, origin, call: { tool: name, input: parsed.data } }),
          );
          sawResult(botId, name, typeof result === "string" ? result : result.text);
          const content =
            typeof result === "string"
              ? [{ type: "text", text: result }]
              : [
                  { type: "text", text: result.text },
                  { type: "image", data: result.jpeg, mimeType: "image/jpeg" },
                ];
          return { content, isError: false };
        } catch (error) {
          return {
            content: [{ type: "text", text: hideKeys(error instanceof Error ? error.message : String(error)) }],
            isError: true,
          };
        }
      }
      default:
        throw Object.assign(new Error(`Method not found: ${message.method}`), { code: -32601 });
    }
  }

  async function handle(req: Request): Promise<Response> {
    const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
    const caller = tokens.get(token);
    if (!caller) return new Response("unknown bot token", { status: 401 });
    return serve(req, caller);
  }

  async function handleThread(req: Request): Promise<Response> {
    const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
    if (!threadToken || token !== threadToken) return new Response("unknown thread token", { status: 401 });
    const threadId = req.headers.get("x-t3-thread")?.trim() ?? "";
    return serve(req, { botId: `${THREAD_CALLER}${threadId}`, role: "thread", ...newCaller() });
  }

  async function serve(
    req: Request,
    caller: Caller & { botId: string; role: ToolRole; worker?: string },
  ): Promise<Response> {
    if (req.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
    const body = (await req.json()) as RpcMessage | RpcMessage[];
    const origin = originOf(caller.botId, caller.worker);
    return toolRun.run({ botId: caller.botId, origin, worker: caller.worker, caller }, () =>
      respond(body, caller, req.signal, origin),
    );
  }

  async function respond(
    body: RpcMessage | RpcMessage[],
    caller: { botId: string; role: ToolRole; worker?: string },
    signal: AbortSignal,
    origin: RunOrigin,
  ): Promise<Response> {
    if (!Array.isArray(body) && body.method === "screen/guard" && caller.role !== "thread" && screenGuard) {
      const { done, prompt } = (body.params ?? {}) as GuardRequest;
      const isCall = done === undefined && prompt === undefined;
      const refused = isCall ? await refusal(caller.botId, caller.worker) : null;
      if (refused) return new Response(`${JSON.stringify({ type: "refused", text: refused })}\n`);
      return screenGuard(caller.botId, body.params ?? {}, signal, origin);
    }
    const batch = Array.isArray(body) ? body : [body];
    const replies = [];
    for (const message of batch) {
      if (message.id === undefined || message.id === null) continue;
      try {
        replies.push({
          jsonrpc: "2.0",
          id: message.id,
          result: await answer(message, caller.botId, caller.role, signal, origin, caller.worker),
        });
      } catch (error) {
        const e = error as Error & { code?: number };
        replies.push({ jsonrpc: "2.0", id: message.id, error: { code: e.code ?? -32603, message: e.message } });
      }
    }
    if (!replies.length) return new Response(null, { status: 202 });
    return Response.json(Array.isArray(body) ? replies : replies[0]);
  }

  function revoke(botId: string) {
    primaryWorker.delete(botId);
    for (const [token, caller] of tokens) {
      if (caller.botId !== botId) continue;
      tokens.delete(token);
      tokenOf.delete(JSON.stringify([caller.role, botId, caller.worker]));
    }
  }

  function runApproved(call: ToolCall, ctx: ToolContext & { origin: RunOrigin }, worker?: string) {
    const tool = byName.get(call.tool);
    if (!tool) throw new Error(`No tool named ${call.tool}.`);
    return toolRun.run({ botId: ctx.botId, origin: ctx.origin, worker }, async () => {
      const result = withoutKeys(await tool.run(tool.input.parse(call.input), { ...ctx, call }));
      return typeof result === "string" ? result : result.text;
    });
  }

  return { endpoint, revoke, handle, handleThread, runApproved, tools: () => tools.map((t) => t.name) };
}

export function threadToken(home: string) {
  const file = join(home, "t3-mcp-token");
  if (!existsSync(file)) {
    mkdirSync(home, { recursive: true });
    writeFileSync(file, `${randomBytes(24).toString("hex")}\n`, { mode: 0o600 });
  }
  return readFileSync(file, "utf8").trim();
}
