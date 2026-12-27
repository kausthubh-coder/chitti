import { join } from "node:path";
import type { ScriptGrant } from "@chitti/core/screenAccess.logic";
import { backupsFolder } from "../../backup/backup.logic.ts";

const CHITTI_SECRETS = [
  "secrets",
  "t3-mcp-token",
  "t3-machines.json*",
  "device-auth.sqlite*",
  "account-sign-ins.json",
  "kriyan-oauth.json",
  "passkeys.enc",
  "mcp-secrets.enc",
  "mcp-secrets.key",
  "mcp-servers.json",
  "mcp",
  "browsers",
  "chrome",
  "codex",
  "logins",
  "events.sqlite*",
  "usage.sqlite*",
  "chitti.db*",
];

const USER_SECRETS = [
  ".ssh",
  ".aws",
  ".gnupg",
  ".config/gh",
  ".netrc",
  ".docker",
  ".kube",
  ".codex",
  ".claude/.credentials.json",
  ".claude.json",
  "Library/Keychains",
  "Library/Cookies",
  "Library/Application Support/Google/Chrome",
  "Library/Application Support/1Password",
  "Library/Group Containers",
];

export function scriptReadDenials(paths: {
  chittiHome: string;
  secretsDir: string;
  userHome: string;
  loginFolders: readonly string[];
}): string[] {
  const chittiHomes = [...new Set([paths.chittiHome, join(paths.userHome, ".chitti")])];
  return [
    ...new Set([
      paths.secretsDir,
      ...chittiHomes.flatMap((home) => [backupsFolder(home), ...CHITTI_SECRETS.map((name) => join(home, name))]),
      ...USER_SECRETS.map((name) => join(paths.userHome, name)),
      ...paths.loginFolders.flatMap((dir) =>
        [".credentials.json", ".claude.json", "auth.json"].map((name) => join(dir, name)),
      ),
    ]),
  ];
}

export function claudeSandbox(scripts: ScriptGrant | undefined, denyRead: readonly string[]) {
  const folders = scripts?.folders ?? [];
  return {
    enabled: true,
    failIfUnavailable: true,
    autoAllowBashIfSandboxed: true,
    allowUnsandboxedCommands: false,
    network: scripts?.internet
      ? { allowedDomains: ["*"], allowLocalBinding: false }
      : { allowedDomains: [], strictAllowlist: true, allowLocalBinding: false },
    filesystem: { denyRead: [...denyRead], ...(folders.length ? { allowWrite: [...folders] } : {}) },
  };
}

export function toolRefusal(tool: string, input: Record<string, unknown>, blockedPath?: string): string {
  if (input.dangerouslyDisableSandbox)
    return "Not run: scripts always run in the sandbox. Run the same command again without dangerouslyDisableSandbox.";
  const path = blockedPath ?? input.file_path ?? input.path;
  if (path)
    return `Not done: ${path} is off limits. Use a path in your own folder and carry on. If the job needs another folder, the manager can ask him for it with request_script_access.`;
  return `Not done: Chitti doesn't allow this ${tool} call. Do this step with Chitti's account, browser or file tools and carry on. If none of them can do it, finish the rest of the job and say what's left.`;
}
