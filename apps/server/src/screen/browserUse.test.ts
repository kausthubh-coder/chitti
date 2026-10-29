import { expect, test } from "bun:test";
import { mkdtempSync, readlinkSync } from "node:fs";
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
