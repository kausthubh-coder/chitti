import { join } from "node:path";
import { z } from "zod";
import type { ToolServer } from "./harness.ts";

export const ComputerPrompt = z.object({
  connector_id: z.literal("computer-use"),
  codex_approval_kind: z.literal("mcp_tool_call"),
  tool_name: z.enum([
    "get_app_state",
    "click",
    "drag",
    "paste",
    "press_key",
    "scroll",
    "select_text",
    "set_value",
    "type_text",
  ]),
  tool_params: z.strictObject({ app: z.string().regex(/^[a-zA-Z0-9._-]{1,255}$/) }),
  tool_params_display: z.tuple([z.object({ name: z.literal("app"), value: z.string().trim().min(1).max(160) })]),
  subtitle: z.string().max(1000).optional(),
  riskLevel: z.string().max(60).optional(),
});

export const BrowserPrompt = z.object({
  connector_id: z.literal("browser-use"),
  codex_approval_kind: z.literal("mcp_tool_call"),
  tool_name: z.literal("download_browser_files"),
  origin: z
    .string()
    .max(2048)
    .refine((raw) => {
      const url = URL.parse(raw);
      return (
        !!url &&
        (url.protocol === "http:" || url.protocol === "https:") &&
        !url.username &&
        !url.password &&
        url.pathname === "/" &&
        !url.search &&
        !url.hash
      );
    }),
});

export const ScreenPrompt = z.discriminatedUnion("connector_id", [BrowserPrompt, ComputerPrompt]);

export type StdioServer = { command: string; args: string[]; env: Record<string, string> };

export function computerServer(cuaRepl: Record<string, unknown>): StdioServer | null {
  const { command, args, env } = cuaRepl;
  if (typeof command !== "string") return null;
  return {
    command,
    args: Array.isArray(args) ? args.map(String) : [],
    env: {
      ...(typeof env === "object" && env ? (env as Record<string, string>) : {}),
      CUA_REPL_ENABLED_SURFACES: "computer",
    },
  };
}

export function browserServer(profile: string, folder: string): StdioServer {
  return {
    command: process.execPath,
    args: [join(import.meta.dir, "..", "browser", "browserMcp.ts")],
    env: { CHITTI_BROWSER_PROFILE: profile, CHITTI_BROWSER_FOLDER: folder },
  };
}

export function withScreenLease(server: StdioServer, tools: ToolServer, surface: "browser" | "computer"): StdioServer {
  return {
    command: process.execPath,
    args: [join(import.meta.dir, "screenMcp.ts"), server.command, ...server.args],
    env: {
      ...server.env,
      CHITTI_SCREEN_URL: tools.url,
      CHITTI_SCREEN_TOKEN: tools.token,
      CHITTI_SCREEN_AGENT: tools.agent,
      CHITTI_SCREEN_SURFACE: surface,
    },
  };
}
