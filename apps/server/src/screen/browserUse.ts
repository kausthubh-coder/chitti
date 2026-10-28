import { createHash } from "node:crypto";
import { chmod, mkdir, rename, rm, symlink } from "node:fs/promises";
import { join } from "node:path";
import type { ChittiChrome } from "../logins/chittiChrome.ts";
import type { ChatgptExtension } from "./chatgptExtension.ts";

export const browserUseFolder = (home: string) =>
  join("/tmp", `chitti-browsers-${createHash("sha256").update(home).digest("hex").slice(0, 12)}`);

export function createBrowserUse(opts: {
  home: string;
  chromeFor: (botId: string) => Promise<ChittiChrome>;
  extension: ChatgptExtension;
}) {
  const folder = browserUseFolder(opts.home);
  const loads = new Map<string, { pid: number | null; done: Promise<void> }>();

  return {
    folder,
    async socketFor(botId: string) {
      if (!/^[a-z][a-z0-9-]*$/.test(botId)) throw new Error("Invalid bot id");
      const chrome = await opts.chromeFor(botId);
      let load = loads.get(botId);
      if (load?.pid !== chrome.pid) {
        const done = opts.extension.load(chrome);
        done.catch(() => loads.delete(botId));
        load = { pid: chrome.pid, done };
        loads.set(botId, load);
      }
      await load.done;
      const host = await opts.extension.hostSocket(chrome);
      await mkdir(folder, { recursive: true, mode: 0o700 });
      await chmod(folder, 0o700);
      const link = join(folder, `${botId}.sock`);
      const fresh = `${link}.${process.pid}`;
      await rm(fresh, { force: true });
      await symlink(host, fresh);
      await rename(fresh, link);
      return link;
    },
    async close() {
      await rm(folder, { recursive: true, force: true });
    },
  };
}

export type BrowserUse = ReturnType<typeof createBrowserUse>;
