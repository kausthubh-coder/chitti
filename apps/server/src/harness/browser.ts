import { dirname, join } from "node:path";
import type { BrowserServer } from "./harness.ts";

export const PLAYWRIGHT_MCP = join(dirname(Bun.resolveSync("@playwright/mcp/package.json", import.meta.dir)), "cli.js");

export function browserServer(cdpEndpoint: string, outputDir: string): BrowserServer {
  return {
    command: process.execPath,
    args: [PLAYWRIGHT_MCP, "--cdp-endpoint", cdpEndpoint, "--output-dir", outputDir, "--timeout-navigation", "60000"],
  };
}
