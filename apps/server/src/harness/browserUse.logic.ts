import { join } from "node:path";
import type { ToolServer } from "./harness.ts";

const ALLOWED_PROMPTS = new Set(["access_browser_origin", "upload_browser_files", "download_browser_files"]);

export function acceptsBrowserUse(meta: unknown) {
  if (typeof meta !== "object" || meta === null) return false;
  const { connector_id, tool_name } = meta as Record<string, unknown>;
  return connector_id === "browser-use" && typeof tool_name === "string" && ALLOWED_PROMPTS.has(tool_name);
}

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

export function browserServer(cuaRepl: Record<string, unknown>, socket: string): StdioServer | null {
  const server = computerServer(cuaRepl);
  if (!server) return null;
  return {
    ...server,
    env: {
      ...server.env,
      CUA_REPL_ENABLED_SURFACES: "browser",
      BROWSER_USE_AVAILABLE_BACKENDS: "chrome",
      BROWSER_USE_BACKEND_PATHS: socket,
    },
  };
}

export function withScreenLease(
  server: StdioServer,
  tools: ToolServer,
  surface: "browser" | "computer",
  claude = false,
): StdioServer {
  return {
    command: process.execPath,
    args: [join(import.meta.dir, "screenMcp.ts"), server.command, ...server.args],
    env: {
      ...server.env,
      CHITTI_SCREEN_URL: tools.url,
      CHITTI_SCREEN_TOKEN: tools.token,
      CHITTI_SCREEN_SURFACE: surface,
      ...(claude ? { CHITTI_SCREEN_CLAUDE: "1" } : {}),
    },
  };
}
