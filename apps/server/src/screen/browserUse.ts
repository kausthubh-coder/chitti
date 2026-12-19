import { createHash, randomUUID } from "node:crypto";
import { chmod, mkdir, readlink, rename, rm, symlink } from "node:fs/promises";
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
  const loaded = new Map<string, number | null>();
  const connecting = new Map<string, Promise<string>>();

  async function connect(botId: string, chrome: ChittiChrome) {
    if (loaded.get(botId) !== chrome.pid) {
      await opts.extension.load(chrome);
      loaded.set(botId, chrome.pid);
    }
    try {
      return await opts.extension.hostSocket(chrome);
    } catch {
      loaded.delete(botId);
      await opts.extension.load(chrome);
      const host = await opts.extension.hostSocket(chrome);
      loaded.set(botId, chrome.pid);
      return host;
    }
  }

  function socketPath(botId: string) {
    if (!/^[a-z][a-z0-9-]*$/.test(botId)) throw new Error("Invalid bot id");
    return join(folder, `${botId}.sock`);
  }

  return {
    folder,
    socketPath,
    async socketFor(botId: string) {
      const link = socketPath(botId);
      const chrome = await opts.chromeFor(botId);
      const key = `${botId}:${chrome.pid}`;
      let pending = connecting.get(key);
      if (!pending) {
        pending = connect(botId, chrome).finally(() => connecting.delete(key));
        connecting.set(key, pending);
      }
      const host = await pending;
      if ((await readlink(link).catch(() => null)) === host) return link;
      await mkdir(folder, { recursive: true, mode: 0o700 });
      await chmod(folder, 0o700);
      const fresh = `${link}.${process.pid}.${randomUUID()}`;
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
