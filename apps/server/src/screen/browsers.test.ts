import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBrowsers, seedBrowserProfile } from "./browsers.ts";

test("profile migration copies saved data, skips process locks and never overwrites a bot", async () => {
  const home = await mkdtemp(join(tmpdir(), "chitti-profile-"));
  try {
    const source = join(home, "chrome");
    const destination = join(home, "browsers", "school");
    await mkdir(join(source, "Default"), { recursive: true });
    await writeFile(join(source, "Default", "Cookies"), "saved-session");
    await writeFile(join(source, "Local State"), "encryption-state");
    await symlink("155.0.0.0", join(source, "RunningChromeVersion"));
    await seedBrowserProfile(source, destination);
    expect(await readFile(join(destination, "Default", "Cookies"), "utf8")).toBe("saved-session");
    expect(await readFile(join(destination, "Local State"), "utf8")).toBe("encryption-state");
    await writeFile(join(source, "Default", "Cookies"), "changed");
    await seedBrowserProfile(source, destination);
    expect(await readFile(join(destination, "Default", "Cookies"), "utf8")).toBe("saved-session");
    await symlink(`host-${process.pid}`, join(source, "SingletonLock"));
    await expect(seedBrowserProfile(source, join(home, "browsers", "inbox"))).rejects.toThrow("Close the shared");
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("watching or registering a busy bot never starts Chrome", async () => {
  const home = await mkdtemp(join(tmpdir(), "chitti-lazy-"));
  const browsers = createBrowsers({ home, binary: "/no-browser" });
  try {
    browsers.setBusy("school", true);
    const off = browsers.watch("school");
    expect(await browsers.peek("school")).toBeNull();
    off();
    await browsers.sweep(Date.now() + 600_000);
    expect(await browsers.peek("school")).toBeNull();
  } finally {
    await browsers.close();
    await rm(home, { recursive: true, force: true });
  }
});
