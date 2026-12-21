import { cp, lstat, mkdir, readdir, rename, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { type ChittiChrome, chittiChrome, profileHolder } from "../logins/chittiChrome.ts";
import { clearLiveSite, clearSavedSite, liveCookies, savedCookies } from "../logins/cookies.ts";
import { BROWSER_IDLE_MS, browserProfile, closeIdleBrowser, SKIPPED_PROFILE_FILES } from "./browsers.logic.ts";

export async function seedBrowserProfile(source: string, destination: string) {
  if (await lstat(destination).catch(() => null)) return;
  if (await profileHolder(source)) {
    const shared = chittiChrome({ profileDir: source });
    if (await shared.attach()) await shared.quit();
    if (await profileHolder(source)) throw new Error("Close the shared Chitti Chrome before copying sign-ins");
  }
  await mkdir(dirname(destination), { recursive: true });
  const staging = `${destination}.copying`;
  await rm(staging, { recursive: true, force: true });
  try {
    if (await lstat(source).catch(() => null))
      await cp(source, staging, { recursive: true, filter: (path) => !SKIPPED_PROFILE_FILES.test(basename(path)) });
    else await mkdir(staging, { recursive: true });
    await rename(staging, destination);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

type Entry = { chrome: ChittiChrome; lastUsed: number; viewers: number; masked?: number | null };

export function createBrowsers(opts: {
  home: string;
  binary?: string;
  headless?: boolean;
  idleMs?: number;
  pendingApproval?: (botId: string) => boolean;
  opened?: (botId: string, chrome: ChittiChrome) => Promise<void>;
  report?: (message: string) => void;
}) {
  const entries = new Map<string, Entry>();
  const opening = new Map<string, Promise<Entry>>();
  const busy = new Set<string>();
  let closed = false;
  let copying = Promise.resolve();

  function add(botId: string) {
    const entry = {
      chrome: chittiChrome({
        profileDir: browserProfile(opts.home, botId),
        binary: opts.binary,
        headless: opts.headless,
      }),
      lastUsed: Date.now(),
      viewers: 0,
    };
    entries.set(botId, entry);
    return entry;
  }

  function entryFor(botId: string) {
    const profileDir = browserProfile(opts.home, botId);
    if (closed) throw new Error("Browsers are closed");
    const known = entries.get(botId);
    if (known) return Promise.resolve(known);
    let waiting = opening.get(botId);
    if (!waiting) {
      const seeded = copying.then(() => seedBrowserProfile(join(opts.home, "chrome"), profileDir));
      copying = seeded.catch(() => {});
      waiting = seeded
        .then(() => {
          if (closed) throw new Error("Browsers are closed");
          return entries.get(botId) ?? add(botId);
        })
        .finally(() => opening.delete(botId));
      opening.set(botId, waiting);
    }
    return waiting;
  }

  async function adopt() {
    const folders = await readdir(join(opts.home, "browsers")).catch(() => []);
    for (const botId of folders) {
      if (!/^[a-z][a-z0-9-]*$/.test(botId) || entries.has(botId)) continue;
      if (!(await profileHolder(browserProfile(opts.home, botId)))) continue;
      const entry = add(botId);
      if (!(await entry.chrome.attach())) entries.delete(botId);
    }
  }
  const adopted = adopt().catch((error) => opts.report?.(`Bot browsers: ${error}`));

  async function sweep(now = Date.now()) {
    await adopted;
    for (const [botId, entry] of entries) {
      if (!closeIdleBrowser(now, entry.lastUsed, busy.has(botId), entry.viewers, opts.idleMs ?? BROWSER_IDLE_MS))
        continue;
      if (opts.pendingApproval?.(botId)) continue;
      entries.delete(botId);
      await entry.chrome.quit();
    }
  }
  const timer = setInterval(() => sweep().catch((error) => opts.report?.(`Bot browser idle close: ${error}`)), 30_000);
  timer.unref();

  return {
    async chromeFor(botId: string) {
      await adopted;
      const entry = await entryFor(botId);
      entry.lastUsed = Date.now();
      await entry.chrome.launch();
      if (entry.masked !== entry.chrome.pid) {
        await entry.chrome.send("Extensions.loadUnpacked", { path: join(import.meta.dir, "maskExtension") });
        entry.masked = entry.chrome.pid;
      }
      await opts.opened?.(botId, entry.chrome);
      return entry.chrome;
    },
    async peek(botId: string) {
      await adopted;
      return entries.get(botId)?.chrome ?? null;
    },
    async activeBots() {
      await adopted;
      return [...entries.keys()];
    },
    async cookies(botId: string) {
      await adopted;
      const chrome = entries.get(botId)?.chrome;
      if (chrome && (await chrome.running())) return liveCookies(chrome);
      return savedCookies(browserProfile(opts.home, botId));
    },
    async signOut(botId: string, site: string) {
      await adopted;
      await opening.get(botId)?.catch(() => {});
      const chrome = entries.get(botId)?.chrome;
      if (chrome && (await chrome.running())) return clearLiveSite(chrome, site);
      return clearSavedSite(browserProfile(opts.home, botId), site);
    },
    setBusy(botId: string, value: boolean) {
      if (value) busy.add(botId);
      else busy.delete(botId);
      const entry = entries.get(botId);
      if (entry) entry.lastUsed = Date.now();
    },
    watch(botId: string) {
      const entry = entries.get(botId);
      if (!entry) return () => {};
      entry.viewers++;
      return () => {
        entry.viewers--;
        entry.lastUsed = Date.now();
      };
    },
    sweep,
    async close({ restarting = false } = {}) {
      closed = true;
      clearInterval(timer);
      await adopted;
      await Promise.allSettled(opening.values());
      await Promise.allSettled(
        [...entries]
          .filter(([botId]) => !restarting || !opts.pendingApproval?.(botId))
          .map(([, entry]) => entry.chrome.quit()),
      );
      entries.clear();
    },
  };
}

export type Browsers = ReturnType<typeof createBrowsers>;
