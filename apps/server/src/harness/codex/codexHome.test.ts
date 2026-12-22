import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { computerUsePlugin, prepareCodexHome } from "./codexHome.ts";

function fakeHome() {
  const root = mkdtempSync(join(tmpdir(), "chitti-codex-home-"));
  const realHome = join(root, "me");
  mkdirSync(join(realHome, ".codex"), { recursive: true });
  writeFileSync(join(realHome, ".codex", "auth.json"), "{}");
  return { root, realHome, dir: join(root, "chitti", "codex") };
}

function installComputerUse(realHome: string, version: string, command: string) {
  const plugin = join(computerUsePlugin(realHome), version);
  mkdirSync(join(plugin, ".codex-plugin"), { recursive: true });
  writeFileSync(join(plugin, ".mcp.json"), JSON.stringify({ mcpServers: { cua_repl: { command, args: [] } } }));
  writeFileSync(
    join(plugin, ".codex-plugin", "plugin.json"),
    JSON.stringify({ name: "unified-computer-use", hooks: { hooks: { Stop: [] } } }),
  );
}

test("the bots' Codex home links his sign-in, turns plugins off and keeps only computer use", () => {
  const { realHome, dir } = fakeHome();
  installComputerUse(realHome, "26.901.1", "old-node");
  installComputerUse(realHome, "26.1021.9", "older-patch-node");
  installComputerUse(realHome, "26.1021.20", "new-node");
  mkdirSync(join(dir, "plugins", "cache", "openai-curated-remote", "github"), { recursive: true });

  expect(prepareCodexHome(dir, realHome)).toEqual({
    dir,
    home: join(dir, "home"),
    computerUse: true,
    cuaRepl: {
      command: "new-node",
      args: [],
      env: { CUA_REPL_ENABLED_SURFACES: "computer", HOME: realHome, CODEX_HOME: realpathSync(join(dir, "screen")) },
    },
  });
  expect(Bun.TOML.parse(readFileSync(join(dir, "screen", "config.toml"), "utf8"))).toMatchObject({
    features: { plugins: false },
  });
  expect(readlinkSync(join(dir, "auth.json"))).toBe(join(realHome, ".codex", "auth.json"));
  const config = Bun.TOML.parse(readFileSync(join(dir, "config.toml"), "utf8"));
  expect(config).toMatchObject({
    features: { plugins: false },
  });
  expect(config).not.toHaveProperty("mcp_servers");
  expect(JSON.parse(readFileSync(join(dir, "hooks.json"), "utf8"))).toEqual({ hooks: { Stop: [] } });
  expect(existsSync(join(dir, "plugins"))).toBe(false);
});

test("the runtime can't read a login added while Chitti runs", () => {
  const { realHome, dir } = fakeHome();
  installComputerUse(realHome, "26.1021.20", "new-node");
  const denied = ["/secrets", "/chitti/events.sqlite*"];
  const { cuaRepl } = prepareCodexHome(dir, realHome, undefined, () => denied);
  const blocked = () => (cuaRepl!.env as Record<string, string>).NODE_REPL_DENIED_PATHS;
  expect(blocked()).toBe("/secrets:/chitti/events.sqlite:/chitti/events.sqlite-wal:/chitti/events.sqlite-shm");
  denied.push("/home/.claude-2/.credentials.json");
  expect(blocked()).toEndWith(":/home/.claude-2/.credentials.json");
});

test("without the computer use plugin the bots' Codex gets no MCP servers and no hooks", () => {
  const { realHome, dir } = fakeHome();
  mkdirSync(computerUsePlugin(realHome), { recursive: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "hooks.json"), "{}");
  expect(prepareCodexHome(dir, realHome)).toMatchObject({ computerUse: false, cuaRepl: null });
  expect(Bun.TOML.parse(readFileSync(join(dir, "config.toml"), "utf8"))).not.toHaveProperty("mcp_servers");
  expect(existsSync(join(dir, "hooks.json"))).toBe(false);
});
