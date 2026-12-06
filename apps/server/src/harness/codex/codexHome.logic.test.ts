import { expect, test } from "bun:test";
import { codexHomeConfig, computerUseFrom, tomlTable } from "./codexHome.logic.ts";

const server = {
  command: "/Applications/ChatGPT.app/node",
  args: ["cua-repl.mjs"],
  enabled_tools: ["js", "turn_ended"],
  startup_timeout_sec: 120,
  env: { CODEX_HOME: "/Users/me/.codex" },
  tools: { js: { output_token_limit: 25000 } },
};
const hooks = { hooks: { Stop: [{ hooks: [{ type: "mcp_tool", server: "cua_repl", tool: "turn_ended" }] }] } };

test("Codex can read the plugin's command, environment and nested tool options from TOML", () => {
  expect(Bun.TOML.parse(tomlTable("mcp_servers.cua_repl", server).join("\n"))).toEqual({
    mcp_servers: { cua_repl: server },
  });
});

test("the bots' config turns plugins and Codex memories off and adds computer use for the Mac's apps only", () => {
  const base = {
    project_root_markers: [],
    features: { apps: false, plugins: false, memories: false },
    memories: { generate_memories: false, use_memories: false },
    shell_environment_policy: { set: { HOME: "/Users/me" } },
  };
  expect(Bun.TOML.parse(codexHomeConfig("/Users/me", null))).toEqual(base);
  expect(Bun.TOML.parse(codexHomeConfig("/Users/me", { server, hooks }))).toEqual({
    ...base,
    mcp_servers: {
      cua_repl: {
        ...server,
        env: { ...server.env, CUA_REPL_ENABLED_SURFACES: "computer", HOME: "/Users/me" },
      },
    },
  });
});

test("computer use needs both the cua_repl server and the plugin's hooks", () => {
  expect(computerUseFrom({ mcpServers: { cua_repl: server } }, { hooks })).toEqual({ server, hooks });
  expect(computerUseFrom({ mcpServers: { other: server } }, { hooks })).toBeNull();
  expect(computerUseFrom({ mcpServers: { cua_repl: server } }, {})).toBeNull();
});
