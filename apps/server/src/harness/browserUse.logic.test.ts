import { expect, test } from "bun:test";
import { acceptsBrowserUse, browserServer, throughShim } from "./browserUse.logic.ts";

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

test("Claude reaches the same server through the shim", () => {
  const server = browserServer(cuaRepl, "/tmp/chitti-browsers-1/school.sock")!;
  expect(throughShim(server, "/app/codexBrowser.ts", "/bin/bun")).toEqual({
    ...server,
    command: "/bin/bun",
    args: ["/app/codexBrowser.ts", "/Applications/ChatGPT.app/node", "cua-repl.mjs"],
  });
});
