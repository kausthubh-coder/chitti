import { lstatSync, mkdirSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export type CodexHome = { dir: string; home: string };

export function codexHomeConfig(realHome: string): string {
  return [
    "project_root_markers = []",
    "",
    "[features]",
    "apps = false",
    "",
    "[shell_environment_policy]",
    `set = { HOME = ${JSON.stringify(realHome)} }`,
    "",
  ].join("\n");
}

export function prepareCodexHome(dir: string, realHome = homedir()): CodexHome {
  const home = join(dir, "home");
  mkdirSync(home, { recursive: true });
  writeFileSync(join(dir, "config.toml"), codexHomeConfig(realHome));
  const auth = join(dir, "auth.json");
  const source = join(realHome, ".codex", "auth.json");
  if (linkTarget(auth) !== source) {
    rmSync(auth, { force: true });
    symlinkSync(source, auth);
  }
  return { dir, home };
}

function linkTarget(path: string) {
  try {
    return lstatSync(path).isSymbolicLink() ? readlinkSync(path) : null;
  } catch {
    return null;
  }
}
