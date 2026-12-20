import { expect, test } from "bun:test";
import { acceptsBrowserUse, autoAcceptBrowserUse, browserServer, withScreenLease } from "./browserUse.logic.ts";

const prompt = (tool_name: string, connector_id = "browser-use") => ({
  codex_approval_kind: "mcp_tool_call",
  connector_id,
  connector_name: "Browser use",
  origin: "https://en.wikipedia.org",
  tool_name,
});

test("bots may open any site, upload and download in their own Chrome", () => {
  expect(acceptsBrowserUse(prompt("access_browser_origin"))).toBe(true);
  expect(acceptsBrowserUse(prompt("upload_browser_files"))).toBe(true);
  expect(acceptsBrowserUse(prompt("download_browser_files"))).toBe(true);
});

test("raw CDP, browsing history, WebMCP, safety checks and other servers' prompts are declined", () => {
  expect(acceptsBrowserUse(prompt("access_browser_origin_with_raw_cdp"))).toBe(false);
  expect(acceptsBrowserUse({ ...prompt("history"), sensitive_data: "browsing_history", tool_name: undefined })).toBe(
    false,
  );
  expect(acceptsBrowserUse(prompt("automated_safety_precheck.click"))).toBe(false);
  expect(acceptsBrowserUse(prompt("access_browser_origin", "gmail"))).toBe(false);
  expect(acceptsBrowserUse(null)).toBe(false);
  expect(acceptsBrowserUse("access_browser_origin")).toBe(false);
});

const cuaRepl = {
  command: "/Applications/ChatGPT.app/node",
  args: ["cua-repl.mjs"],
  enabled_tools: ["js", "js_reset", "turn_ended"],
  env: {
    CODEX_HOME: "/Users/me/.codex",
    CUA_REPL_ENABLED_SURFACES: "browser,computer",
    BROWSER_USE_AVAILABLE_BACKENDS: "chrome,iab,mcpapps",
  },
};

test("the browser server is ChatGPT's cua_repl with only the browser, pinned to one bot's Chrome", () => {
  expect(browserServer(cuaRepl, "/tmp/chitti-browsers-1/school.sock")).toEqual({
    command: "/Applications/ChatGPT.app/node",
    args: ["cua-repl.mjs"],
    env: {
      CODEX_HOME: "/Users/me/.codex",
      CUA_REPL_ENABLED_SURFACES: "browser",
      BROWSER_USE_AVAILABLE_BACKENDS: "chrome",
      BROWSER_USE_BACKEND_PATHS: "/tmp/chitti-browsers-1/school.sock",
    },
  });
  expect(browserServer({ args: [] }, "/tmp/x.sock")).toBeNull();
});

test("Claude reaches its pinned browser through the lease gate", () => {
  const server = browserServer(cuaRepl, "/tmp/chitti-browsers-1/school.sock")!;
  const tools = { url: "http://127.0.0.1:1/mcp", token: "test" };
  expect(withScreenLease(server, tools, "browser", true)).toEqual({
    command: process.execPath,
    args: [expect.stringMatching(/\/screenMcp\.ts$/), "/Applications/ChatGPT.app/node", "cua-repl.mjs"],
    env: {
      ...server.env,
      CHITTI_SCREEN_URL: tools.url,
      CHITTI_SCREEN_TOKEN: tools.token,
      CHITTI_SCREEN_SURFACE: "browser",
      CHITTI_SCREEN_CLAUDE: "1",
    },
  });
});

test("only Chitti can supply approved files, never the raw browser prompt", () => {
  expect(autoAcceptBrowserUse(prompt("upload_browser_files"))).toBe(false);
  expect(autoAcceptBrowserUse(prompt("access_browser_origin"))).toBe(true);
  expect(autoAcceptBrowserUse(prompt("download_browser_files"))).toBe(true);
});
