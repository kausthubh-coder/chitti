import { join } from "node:path";
import type { ScriptGrant } from "@chitti/core/screenAccess.logic";

export function scriptProfile(paths: {
  cwd: string;
  scripts: ScriptGrant | undefined;
  denyRead: readonly string[];
  codexHome: string | undefined;
}) {
  const each = (access: "read" | "write" | "deny", folders: readonly string[]) =>
    Object.fromEntries(folders.map((folder) => [folder, access]));
  const rules = {
    filesystem: {
      ":root": "read",
      ...each("write", [paths.cwd, ...(paths.scripts?.folders ?? [])]),
      ...each("read", paths.codexHome ? [join(paths.codexHome, "shell_snapshots")] : []),
      ...each("deny", paths.denyRead),
    },
    network: { enabled: false },
  };
  return { id: `chitti_scripts_${Bun.hash(JSON.stringify(rules)).toString(36)}`, rules };
}
