import { expect, test } from "bun:test";
import { mkdtempSync, readlinkSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChittiChrome } from "../logins/chittiChrome.ts";
import { createBrowserUse } from "./browserUse.ts";
import type { ChatgptExtension } from "./chatgptExtension.ts";

test("workers starting at once all get the bot's browser socket", async () => {
  const home = mkdtempSync(join(tmpdir(), "chitti-browser-use-"));
  const host = join(home, "host.sock");
  const browserUse = createBrowserUse({
    home,
    chromeFor: async () => ({ pid: 4242 }) as ChittiChrome,
    extension: { load: async () => {}, hostSocket: async () => host } as unknown as ChatgptExtension,
  });
  try {
    const links = await Promise.allSettled(Array.from({ length: 30 }, () => browserUse.socketFor("school")));
    expect(links.filter((l) => l.status === "rejected")).toEqual([]);
    const link = join(browserUse.folder, "school.sock");
    expect(new Set(links.map((l) => l.status === "fulfilled" && l.value))).toEqual(new Set([link]));
    expect(readlinkSync(link)).toBe(host);
  } finally {
    await browserUse.close();
  }
});

test("a lost extension connection gets one shared repair without restarting Chrome or replaying a page action", async () => {
  const home = mkdtempSync(join(tmpdir(), "chitti-reconnect-"));
  let loads = 0;
  let lost = false;
  const browserUse = createBrowserUse({
    home,
    chromeFor: async () => ({ pid: 4242 }) as ChittiChrome,
    extension: {
      load: async () => {
        loads++;
      },
      hostSocket: async () => {
        if (lost && loads === 1) throw new Error("Host disconnected");
        return join(home, `host-${loads}`);
      },
    } as unknown as ChatgptExtension,
  });
  try {
    const link = await browserUse.socketFor("jobs");
    lost = true;
    await Promise.all([browserUse.socketFor("jobs"), browserUse.socketFor("jobs")]);
    expect(readlinkSync(link)).toBe(join(home, "host-2"));
    expect(loads).toBe(2);
  } finally {
    await browserUse.close();
    rmSync(home, { recursive: true, force: true });
  }
});

test("a worker can start without Chrome and reach its own profile after the extension comes back", async () => {
  const home = mkdtempSync(join(tmpdir(), "chitti-late-browser-"));
  let launches = 0;
  let ready = false;
  const chrome = { pid: 4132 } as ChittiChrome;
  const browser = createBrowserUse({
    home,
    chromeFor: async () => {
      launches++;
      return chrome;
    },
    extension: {
      load: async () => {
        if (!ready) throw new Error("extension unavailable");
      },
      hostSocket: async () => join(home, "jobs-host"),
    } as unknown as ChatgptExtension,
  });
  try {
    const socket = browser.socketPath("jobs");
    expect(launches).toBe(0);
    expect(() => browser.socketPath("../other")).toThrow("Invalid bot id");
    await expect(browser.socketFor("jobs")).rejects.toThrow("extension unavailable");
    ready = true;
    expect(await browser.socketFor("jobs")).toBe(socket);
    expect(readlinkSync(socket)).toBe(join(home, "jobs-host"));
  } finally {
    await browser.close();
    rmSync(home, { recursive: true, force: true });
  }
});
