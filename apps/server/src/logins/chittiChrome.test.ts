import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chittiChrome, profileHolder } from "./chittiChrome.ts";

const started: ReturnType<typeof Bun.spawn>[] = [];
afterEach(() => {
  for (const chrome of started.splice(0)) chrome.kill("SIGKILL");
});

function fakeChrome() {
  const dir = mkdtempSync(join(tmpdir(), "chitti-chrome-"));
  const profileDir = join(dir, "bot");
  const binary = join(dir, "chrome");
  writeFileSync(
    binary,
    `#!${process.execPath}
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
process.on("SIGTERM", () => {});
const frozen = process.argv.includes("--frozen");
const dir = ${JSON.stringify(profileDir)};
mkdirSync(dir, { recursive: true });
const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => (frozen ? new Promise(() => {}) : Response.json({})) });
rmSync(dir + "/SingletonLock", { force: true });
symlinkSync("mac-" + process.pid, dir + "/SingletonLock");
writeFileSync(dir + "/DevToolsActivePort", server.port + "\\n");
`,
    { mode: 0o755 },
  );
  const open = async (...args: string[]) => {
    const chrome = Bun.spawn([binary, `--user-data-dir=${profileDir}`, "--frozen", ...args]);
    started.push(chrome);
    while (!existsSync(join(profileDir, "DevToolsActivePort"))) await Bun.sleep(20);
    return chrome;
  };
  return { open, profileDir, chrome: chittiChrome({ profileDir, binary }) };
}

test("a bot's own Chrome that froze is replaced instead of locking the bot out", async () => {
  const { open, profileDir, chrome } = fakeChrome();
  const frozen = await open("--remote-debugging-port=0");
  await chrome.launch();
  try {
    expect(await chrome.running()).toBe(true);
    expect(chrome.pid).not.toBe(frozen.pid);
    expect(await profileHolder(profileDir)).toBe(chrome.pid);
    expect(await frozen.exited).not.toBe(0);
  } finally {
    process.kill(chrome.pid!, "SIGKILL");
  }
}, 30_000);

test("a Chrome that someone else opened on the profile is left alone", async () => {
  const { open, chrome } = fakeChrome();
  const theirs = await open();
  await expect(chrome.launch()).rejects.toThrow("Another Chrome has this profile open");
  expect(theirs.exitCode).toBeNull();
  expect(theirs.killed).toBe(false);
}, 30_000);
