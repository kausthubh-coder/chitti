import { expect, test } from "bun:test";
import { join } from "node:path";
import { BrowserPrompt, browserServer, withScreenLease } from "./browserUse.logic.ts";

const prompt = (tool_name: string, connector_id = "browser-use") => ({
  codex_approval_kind: "mcp_tool_call",
  connector_id,
  connector_name: "Browser use",
  origin: "https://en.wikipedia.org",
  tool_name,
});

const accepts = (meta: unknown) => BrowserPrompt.safeParse(meta).success;

test("a bot's browser asks only about downloads; any other prompt or another server's is declined", () => {
  expect(accepts(prompt("download_browser_files"))).toBe(true);
  expect(accepts(prompt("access_browser_origin_with_raw_cdp"))).toBe(false);
  expect(accepts(prompt("download_browser_files", "gmail"))).toBe(false);
  expect(accepts(null)).toBe(false);
  expect(accepts("download_browser_files")).toBe(false);
});

test("the browser server is Chitti's own, for one bot's Chrome and folder, behind the lease gate", () => {
  const server = browserServer("/chitti/browsers/school", "/chitti/bots/school");
  const tools = { url: "http://127.0.0.1:1/mcp", token: "test", agent: "manager" };
  expect(withScreenLease(server, tools, "browser")).toEqual({
    command: process.execPath,
    args: [
      join(import.meta.dir, "screenMcp.ts"),
      process.execPath,
      join(import.meta.dir, "..", "browser", "browserMcp.ts"),
    ],
    env: {
      CHITTI_BROWSER_PROFILE: "/chitti/browsers/school",
      CHITTI_BROWSER_FOLDER: "/chitti/bots/school",
      CHITTI_SCREEN_URL: tools.url,
      CHITTI_SCREEN_TOKEN: tools.token,
      CHITTI_SCREEN_AGENT: tools.agent,
      CHITTI_SCREEN_SURFACE: "browser",
    },
  });
});
