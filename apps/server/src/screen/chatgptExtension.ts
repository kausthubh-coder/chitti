import { existsSync } from "node:fs";
import { copyFile, lstat, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { spawn } from "bun";
import { newestVersion } from "../harness/codex/codexHome.logic.ts";
import { CHROME_BIN, type ChittiChrome } from "../logins/chittiChrome.ts";
import { CHATGPT_EXTENSION_ID, chatgptExtensionUrl, crxContents, NATIVE_HOST } from "./chatgptExtension.logic.ts";

const HOST_PROCESS = "ChatGPT for Chrome";
const ONBOARDING = "/work/extension/installed";

export const nativeHostManifest = (realHome: string) =>
  join(realHome, "Library", "Application Support", "Google", "Chrome", "NativeMessagingHosts", `${NATIVE_HOST}.json`);

async function output(command: string[]) {
  const proc = spawn(command, { stdout: "pipe", stderr: "ignore" });
  const text = await new Response(proc.stdout).text();
  await proc.exited;
  return text;
}

type ExtensionHost = { pid: string; socket: string };

async function findHost(chromePid: number): Promise<ExtensionHost | null> {
  const children = await output(["/bin/ps", "-A", "-o", "pid=,ppid=,command="]);
  const host = children
    .split("\n")
    .map((line) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line))
    .find((m) => m && Number(m[2]) === chromePid && m[3]!.includes(HOST_PROCESS));
  if (!host) return null;
  const pid = host[1]!;
  const files = await output(["/usr/sbin/lsof", "-a", "-U", "-p", pid, "-Fn"]);
  const socket = /^n(\/.*\/codex-browser-use\/[^/\n]+\.sock)$/m.exec(files)?.[1];
  return socket ? { pid, socket } : null;
}

async function stillHosts(chromePid: number, host: ExtensionHost) {
  if (!existsSync(host.socket)) return false;
  const line = await output(["/bin/ps", "-p", host.pid, "-o", "ppid=,command="]);
  return Number.parseInt(line, 10) === chromePid && line.includes(HOST_PROCESS);
}

async function closeOnboarding(chrome: ChittiChrome) {
  for (const deadline = Date.now() + 15_000; Date.now() < deadline; await Bun.sleep(250)) {
    const onboarding = (await chrome.pages().catch(() => [])).find((page) =>
      decodeURIComponent(page.url).includes(ONBOARDING),
    );
    if (onboarding) return chrome.close(onboarding);
  }
}

export function chatgptExtension(opts: { home: string; realHome?: string; report?: (line: string) => void }) {
  const root = join(opts.home, "extensions", "chatgpt");
  let unpacked: Promise<string> | null = null;
  const hostByChrome = new Map<number, ExtensionHost>();

  async function socketOf(chromePid: number) {
    const known = hostByChrome.get(chromePid);
    if (known && (await stillHosts(chromePid, known))) return known.socket;
    const found = await findHost(chromePid);
    if (found) hostByChrome.set(chromePid, found);
    else hostByChrome.delete(chromePid);
    return found?.socket ?? null;
  }

  async function newest() {
    const version = newestVersion((await readdir(root).catch(() => [])).filter((name) => /^[\d.]+$/.test(name)));
    return version ? join(root, version) : null;
  }

  async function download(chromeVersion: string) {
    const response = await fetch(chatgptExtensionUrl(chromeVersion), { signal: AbortSignal.timeout(60_000) });
    if (!response.ok) throw new Error(`the Chrome Web Store answered ${response.status}`);
    const { key, zip } = crxContents(new Uint8Array(await response.arrayBuffer()), CHATGPT_EXTENSION_ID);
    const staging = join(root, `.unpacking-${process.pid}`);
    await rm(staging, { recursive: true, force: true });
    await mkdir(join(staging, "files"), { recursive: true });
    try {
      await Bun.write(join(staging, "extension.zip"), zip);
      const unzip = spawn(["/usr/bin/unzip", "-q", "-o", join(staging, "extension.zip"), "-d", join(staging, "files")]);
      if ((await unzip.exited) !== 0) throw new Error("couldn't unzip the ChatGPT extension");
      const manifestFile = join(staging, "files", "manifest.json");
      const manifest = JSON.parse(await readFile(manifestFile, "utf8")) as { version: string; key?: string };
      await writeFile(manifestFile, JSON.stringify({ ...manifest, key }, null, 2));
      await rm(join(staging, "files", "_metadata"), { recursive: true, force: true });
      const folder = join(root, manifest.version);
      if (!(await lstat(folder).catch(() => null))) await rename(join(staging, "files"), folder);
      return folder;
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }

  function folder() {
    unpacked ??= output([CHROME_BIN, "--version"])
      .then((text) => /\d+(\.\d+)+/.exec(text)?.[0] ?? Promise.reject(new Error("couldn't read Chrome's version")))
      .then(download)
      .catch(async (error) => {
        const existing = await newest();
        if (!existing) {
          unpacked = null;
          throw new Error(`Couldn't get ChatGPT's Chrome extension: ${error instanceof Error ? error.message : error}`);
        }
        opts.report?.(`ChatGPT's Chrome extension didn't update (${error}); using ${existing}`);
        return existing;
      });
    return unpacked;
  }

  return {
    prefetch: folder,
    async load(chrome: ChittiChrome) {
      const hosts = join(chrome.profileDir, "NativeMessagingHosts");
      await mkdir(hosts, { recursive: true });
      await copyFile(nativeHostManifest(opts.realHome ?? homedir()), join(hosts, `${NATIVE_HOST}.json`)).catch(() => {
        throw new Error("ChatGPT's Chrome extension host isn't installed on this Mac: open ChatGPT and turn on Chrome");
      });
      const path = await folder();
      await chrome.send("Extensions.loadUnpacked", { path });
      void closeOnboarding(chrome);
    },
    async hostSocket(chrome: ChittiChrome, timeoutMs = 15_000) {
      for (const deadline = Date.now() + timeoutMs; Date.now() < deadline; await Bun.sleep(100)) {
        const socket = chrome.pid ? await socketOf(chrome.pid) : null;
        if (socket) return socket;
      }
      throw new Error("ChatGPT's Chrome extension didn't connect to its host");
    },
  };
}

export type ChatgptExtension = ReturnType<typeof chatgptExtension>;
