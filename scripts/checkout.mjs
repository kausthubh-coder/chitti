import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const ENV_FILE = ".env.local";
export const PRODUCTION_HOME = join(homedir(), ".chitti");
export const PRODUCTION_PORT = 4870;

export function productionPublicUrl() {
  const path = join(homedir(), ".config", "chitti", "public-url");
  if (!existsSync(path)) throw new Error(`Set CHITTI_PUBLIC_URL by saving the Tailscale HTTPS origin in ${path}.`);
  const value = readFileSync(path, "utf8").trim();
  const url = URL.canParse(value) ? new URL(value) : null;
  if (url?.protocol !== "https:" || url.origin !== value || !/^[a-z0-9.-]+\.ts\.net$/.test(url.hostname)) {
    throw new Error(`Set CHITTI_PUBLIC_URL to a Tailscale HTTPS origin in ${path}.`);
  }
  return value;
}

export const git = (...args) =>
  execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

export const mainCheckout = () => dirname(resolve(root, git("rev-parse", "--git-common-dir")));

export const samePath = (a, b) => resolve(a) === resolve(b);

export const otherCheckouts = () =>
  git("worktree", "list", "--porcelain")
    .split("\n")
    .filter((l) => l.startsWith("worktree "))
    .map((l) => resolve(l.slice("worktree ".length)))
    .filter((dir) => !samePath(dir, root));

export function readEnv(dir = root) {
  const path = join(dir, ENV_FILE);
  if (!existsSync(path)) return null;
  return Object.fromEntries(
    readFileSync(path, "utf8")
      .split("\n")
      .filter((l) => /^[A-Z0-9_]+=/.test(l))
      .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]),
  );
}

export function writeEnv(values, dir = root) {
  const path = join(dir, ENV_FILE);
  let text = existsSync(path) ? readFileSync(path, "utf8") : "";
  for (const [name, value] of Object.entries(values)) {
    const line = new RegExp(`^${name}=.*$`, "m");
    text = line.test(text) ? text.replace(line, `${name}=${value}`) : `${text.replace(/\s*$/, "")}\n${name}=${value}\n`;
  }
  writeFileSync(path, text.replace(/^\n/, ""));
}

export const inCloud =
  process.env.CLAUDE_CODE_REMOTE === "true" || Boolean(process.env.CODEX_CI) || process.env.CLOUD === "1";
