import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, readlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepareCodexHome } from "./codexHome.ts";

test("the bots' Codex home links his sign-in and holds only Chitti's minimal config", () => {
  const root = mkdtempSync(join(tmpdir(), "chitti-codex-home-"));
  const realHome = join(root, "me");
  mkdirSync(join(realHome, ".codex"), { recursive: true });
  writeFileSync(join(realHome, ".codex", "auth.json"), "{}");
  const dir = join(root, "chitti", "codex");

  expect(prepareCodexHome(dir, realHome)).toEqual({ dir, home: join(dir, "home") });
  expect(readlinkSync(join(dir, "auth.json"))).toBe(join(realHome, ".codex", "auth.json"));
  expect(readFileSync(join(dir, "config.toml"), "utf8")).toBe(
    `project_root_markers = []\n\n[features]\napps = false\n\n[shell_environment_policy]\nset = { HOME = "${realHome}" }\n`,
  );

  writeFileSync(join(dir, "config.toml"), 'model = "other"\n[mcp_servers.node_repl]\ncommand = "node"\n');
  prepareCodexHome(dir, realHome);
  expect(readFileSync(join(dir, "config.toml"), "utf8")).not.toContain("mcp_servers");
  expect(readlinkSync(join(dir, "auth.json"))).toBe(join(realHome, ".codex", "auth.json"));
});
