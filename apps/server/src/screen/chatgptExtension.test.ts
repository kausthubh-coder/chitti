import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { ChittiChrome } from "../logins/chittiChrome.ts";
import { chatgptExtension } from "./chatgptExtension.ts";

const HOST = `require("node:net").createServer((s) => s.on("error", () => {})).listen(process.argv[1], () => console.log("ready"))`;

async function startHost(socket: string) {
  const host = Bun.spawn([process.execPath, "-e", HOST, socket, "ChatGPT for Chrome"], { stdout: "pipe" });
  await host.stdout.getReader().read();
  return host;
}

test.if(process.platform === "darwin")(
  "a browser call finds the extension's host again after it restarts on a new socket",
  async () => {
    const home = mkdtempSync("/tmp/chitti-host-");
    const sockets = join(home, "codex-browser-use");
    mkdirSync(sockets);
    const [first, second] = [join(sockets, "first.sock"), join(sockets, "second.sock")];
    const extension = chatgptExtension({ home });
    const chrome = { pid: process.pid } as ChittiChrome;
    let host = await startHost(first);
    try {
      expect(await extension.hostSocket(chrome)).toEndWith(first);
      expect(await extension.hostSocket(chrome)).toEndWith(first);
      host.kill("SIGKILL");
      await host.exited;
      await expect(extension.hostSocket(chrome, 300)).rejects.toThrow("didn't connect to its host");
      host = await startHost(second);
      expect(await extension.hostSocket(chrome)).toEndWith(second);
    } finally {
      host.kill("SIGKILL");
      rmSync(home, { recursive: true, force: true });
    }
  },
);
