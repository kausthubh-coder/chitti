import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  type ComputerUse,
  codexHomeConfig,
  computerUseFrom,
  type JsonTable,
  macAppsEnv,
  newestVersion,
} from "./codexHome.logic.ts";

export type CodexHome = { dir: string; home: string; computerUse: boolean; cuaRepl: JsonTable | null };

export const computerUsePlugin = (realHome: string) =>
  join(realHome, ".codex", "plugins", "cache", "openai-bundled", "unified-computer-use");

export function readComputerUse(realHome: string): ComputerUse | null {
  const root = computerUsePlugin(realHome);
  if (!existsSync(root)) return null;
  const version = newestVersion(readdirSync(root).filter((name) => existsSync(join(root, name, ".mcp.json"))));
  if (!version) return null;
  try {
    return computerUseFrom(
      JSON.parse(readFileSync(join(root, version, ".mcp.json"), "utf8")),
      JSON.parse(readFileSync(join(root, version, ".codex-plugin", "plugin.json"), "utf8")),
    );
  } catch {
    return null;
  }
}

export function prepareCodexHome(
  dir: string,
  realHome = homedir(),
  signInFolder = join(realHome, ".codex"),
  denyRead: () => readonly string[] = () => [],
): CodexHome {
  const home = join(dir, "home");
  mkdirSync(home, { recursive: true });
  const computerUse = readComputerUse(realHome);
  writeFileSync(join(dir, "config.toml"), codexHomeConfig(realHome));
  const hooks = join(dir, "hooks.json");
  if (computerUse) writeFileSync(hooks, `${JSON.stringify(computerUse.hooks, null, 2)}\n`);
  else rmSync(hooks, { force: true });
  rmSync(join(dir, "plugins"), { recursive: true, force: true });
  const auth = join(dir, "auth.json");
  const source = join(signInFolder, "auth.json");
  if (signInFolder !== dir && linkTarget(auth) !== source) {
    rmSync(auth, { force: true });
    symlinkSync(source, auth);
  }
  const screenHome = join(realpathSync(dir), "screen");
  mkdirSync(screenHome, { recursive: true });
  writeFileSync(join(screenHome, "config.toml"), codexHomeConfig(realHome));
  return {
    dir,
    home,
    computerUse: Boolean(computerUse),
    cuaRepl: computerUse
      ? {
          ...computerUse.server,
          get env() {
            return { ...macAppsEnv(computerUse.server, realHome, denyRead()), CODEX_HOME: screenHome };
          },
        }
      : null,
  };
}

function linkTarget(path: string) {
  try {
    return lstatSync(path).isSymbolicLink() ? readlinkSync(path) : null;
  } catch {
    return null;
  }
}
