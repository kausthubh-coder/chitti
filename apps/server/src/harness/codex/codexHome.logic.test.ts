import { expect, test } from "bun:test";
import { codexHomeConfig, computerUseFrom, newestVersion, tomlTable } from "./codexHome.logic.ts";

const server = {
  command: "/Applications/ChatGPT.app/node",
  args: ["cua-repl.mjs"],
  enabled_tools: ["js", "turn_ended"],
  startup_timeout_sec: 120,
  env: { CODEX_HOME: "/Users/me/.codex" },
  tools: { js: { output_token_limit: 25000 } },
};
const hooks = { hooks: { Stop: [{ hooks: [{ type: "mcp_tool", server: "cua_repl", tool: "turn_ended" }] }] } };

test("an MCP server from a plugin becomes TOML tables, nested tables after the keys", () => {
  expect(tomlTable("mcp_servers.cua_repl", server)).toEqual([
    "[mcp_servers.cua_repl]",
    '"command" = "/Applications/ChatGPT.app/node"',
    '"args" = ["cua-repl.mjs"]',
    '"enabled_tools" = ["js","turn_ended"]',
    '"startup_timeout_sec" = 120',
    "",
    '[mcp_servers.cua_repl."env"]',
    '"CODEX_HOME" = "/Users/me/.codex"',
    "",
    '[mcp_servers.cua_repl."tools"]',
    "",
    '[mcp_servers.cua_repl."tools"."js"]',
    '"output_token_limit" = 25000',
    "",
  ]);
});

test("the bots' config turns plugins and Codex memories off and adds computer use for the Mac's apps only", () => {
  const withCu = codexHomeConfig("/Users/me", { server, hooks });
  expect(withCu).toStartWith(
    'project_root_markers = []\n\n[features]\napps = false\nplugins = false\nmemories = false\n\n[memories]\ngenerate_memories = false\nuse_memories = false\n\n[shell_environment_policy]\nset = { HOME = "/Users/me" }\n\n[mcp_servers.cua_repl]\n',
  );
  expect(withCu.match(/^\[mcp_servers\.[a-z_]+\]$/gm)).toEqual(["[mcp_servers.cua_repl]"]);
  expect(withCu).toContain(
    '[mcp_servers.cua_repl."env"]\n"CODEX_HOME" = "/Users/me/.codex"\n"CUA_REPL_ENABLED_SURFACES" = "computer"\n"HOME" = "/Users/me"\n',
  );
  expect(codexHomeConfig("/Users/me", null)).not.toContain("mcp_servers");
});

test("the newest plugin version wins by number, not by text", () => {
  expect(newestVersion(["26.901.22334", "26.1021.31345", "26.1021.9"])).toBe("26.1021.31345");
  expect(newestVersion([])).toBeNull();
});

test("computer use needs both the cua_repl server and the plugin's hooks", () => {
  expect(computerUseFrom({ mcpServers: { cua_repl: server } }, { hooks })).toEqual({ server, hooks });
  expect(computerUseFrom({ mcpServers: { other: server } }, { hooks })).toBeNull();
  expect(computerUseFrom({ mcpServers: { cua_repl: server } }, {})).toBeNull();
});
