import { spawn } from "node:child_process";
import { mkdir, readFile, readlink, rm } from "node:fs/promises";
import { join } from "node:path";
import { Cdp } from "./cdp.ts";
import { hostOf, matchesHost } from "./hosts.logic.ts";

export const CHROME_BIN = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

export type Target = { id: string; type: string; url: string; title: string; webSocketDebuggerUrl: string };

export async function profileHolder(profileDir: string) {
  const lock = await readlink(join(profileDir, "SingletonLock")).catch(() => null);
  const pid = Number(lock?.split("-").at(-1));
  return Number.isInteger(pid) && pid > 0 && alive(pid) ? pid : null;
}

function alive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

async function debuggingPort(profileDir: string) {
  const text = await readFile(join(profileDir, "DevToolsActivePort"), "utf8").catch(() => "");
  const port = Number(text.split("\n")[0]);
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : null;
}

async function answers(port: number) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(2000) });
    return res.ok;
  } catch {
    return false;
  }
}

export function chittiChrome(opts: { profileDir: string; binary?: string; headless?: boolean }) {
  let port: number | null = null;
  let owner: number | null = null;
  let launching: Promise<void> | null = null;

  const base = () => {
    if (!port) throw new Error("Chitti's Chrome isn't running");
    return `http://127.0.0.1:${port}`;
  };
  const json = async <T>(path: string, init?: RequestInit) =>
    (await (
      await fetch(`${base()}${path}`, {
        ...init,
        signal: init?.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(5000)]) : AbortSignal.timeout(5000),
      })
    ).json()) as T;

  async function running() {
    return port !== null && (await answers(port));
  }

  async function attach() {
    const pid = await profileHolder(opts.profileDir);
    const found = await debuggingPort(opts.profileDir);
    if (!pid || !found || !(await answers(found))) return false;
    const version = (await (await fetch(`http://127.0.0.1:${found}/json/version`)).json()) as {
      webSocketDebuggerUrl: string;
    };
    const cdp = new Cdp(version.webSocketDebuggerUrl);
    try {
      const info = await cdp.send<{ processInfo: { type: string; id: number }[] }>("SystemInfo.getProcessInfo");
      if (!info.processInfo.some((p) => p.type === "browser" && p.id === pid)) return false;
    } finally {
      cdp.close();
    }
    port = found;
    owner = pid;
    return true;
  }

  async function start() {
    if (await running()) return;
    port = null;
    if (await attach()) return;
    if (await profileHolder(opts.profileDir)) throw new Error("Another Chrome has this profile open");
    await mkdir(opts.profileDir, { recursive: true });
    await rm(join(opts.profileDir, "DevToolsActivePort"), { force: true });
    const spawned = spawn(
      opts.binary ?? CHROME_BIN,
      [
        `--user-data-dir=${opts.profileDir}`,
        "--remote-debugging-port=0",
        "--remote-allow-origins=*",
        "--no-first-run",
        "--no-default-browser-check",
        "--window-size=1280,800",
        "--disable-blink-features=AutomationControlled",
        "--silent-debugger-extension-api",
        ...(opts.headless ? ["--headless=new"] : []),
        "about:blank",
      ],
      { detached: true, stdio: "ignore" },
    );
    let failure: Error | null = null;
    spawned.on("error", (error) => {
      failure = error;
    });
    spawned.unref();
    for (let i = 0; i < 80; i++) {
      if (failure) throw failure;
      const found = await debuggingPort(opts.profileDir);
      if (found && (await answers(found))) {
        port = found;
        owner = spawned.pid ?? null;
        return;
      }
      await Bun.sleep(250);
    }
    spawned.kill("SIGTERM");
    throw new Error("Chitti's Chrome didn't start");
  }

  function launch() {
    launching ??= start().finally(() => {
      launching = null;
    });
    return launching;
  }

  return {
    profileDir: opts.profileDir,
    get endpoint() {
      return base();
    },
    get pid() {
      return owner;
    },
    launch,
    attach,
    running,
    version: (signal?: AbortSignal) => json<{ webSocketDebuggerUrl: string }>("/json/version", { signal }),
    async send<T>(method: string, params: Record<string, unknown> = {}) {
      const cdp = new Cdp((await json<{ webSocketDebuggerUrl: string }>("/json/version")).webSocketDebuggerUrl);
      try {
        await cdp.ready;
        return await cdp.send<T>(method, params);
      } finally {
        cdp.close();
      }
    },
    async close(target: Target) {
      await fetch(`${base()}/json/close/${target.id}`, { signal: AbortSignal.timeout(5000) }).catch(() => {});
    },
    async quit() {
      const pid = owner;
      if (await running()) {
        const version = await json<{ webSocketDebuggerUrl: string }>("/json/version");
        const cdp = new Cdp(version.webSocketDebuggerUrl);
        await cdp.send("Browser.close").catch(() => {});
        cdp.close();
      }
      port = null;
      owner = null;
      if (!pid) return;
      for (const signal of [null, "SIGTERM", "SIGKILL"] as const) {
        if (signal && alive(pid)) process.kill(pid, signal);
        for (let i = 0; i < 100 && alive(pid); i++) await Bun.sleep(50);
      }
    },
    async open(url: string, check?: () => void): Promise<Target> {
      await launch();
      check?.();
      return json<Target>(`/json/new?${encodeURIComponent(url)}`, { method: "PUT" });
    },
    async targets(signal?: AbortSignal): Promise<Target[]> {
      return (await json<Target[]>("/json/list", { signal })).filter((t) => t.type === "page");
    },
    async pages(): Promise<Target[]> {
      if (!(await running())) return [];
      return (await json<Target[]>("/json/list")).filter((t) => t.type === "page");
    },
    async activePage(pages: Target[]) {
      const done = new AbortController();
      const signal = AbortSignal.any([done.signal, AbortSignal.timeout(1500)]);
      try {
        return await Promise.any(
          pages.map(async (page) => {
            const cdp = new Cdp(page.webSocketDebuggerUrl, signal);
            try {
              const result = await cdp.send<{ result: { value: boolean } }>(
                "Runtime.evaluate",
                {
                  expression: "document.visibilityState === 'visible'",
                  returnByValue: true,
                },
                undefined,
                signal,
              );
              if (!result.result.value) throw new Error("Hidden tab");
              return page;
            } finally {
              cdp.close();
            }
          }),
        ).catch(() => null);
      } finally {
        done.abort();
      }
    },
    async pageFor(host: string): Promise<Target | null> {
      if (!(await running())) return null;
      const pages = (await json<Target[]>("/json/list")).filter((t) => t.type === "page");
      return pages.find((t) => matchesHost(hostOf(t.url) ?? "", host)) ?? null;
    },
    async textOf(target: Target): Promise<string> {
      const cdp = new Cdp(target.webSocketDebuggerUrl);
      try {
        await cdp.ready;
        const read = await cdp.send<{ result: { value?: string } }>("Runtime.evaluate", {
          expression: "document.body ? document.body.innerText.slice(0, 2000) : ''",
          returnByValue: true,
        });
        return read.result.value ?? "";
      } finally {
        cdp.close();
      }
    },
    connect: async (target: Target, signal?: AbortSignal, check?: () => void) => {
      const cdp = new Cdp(target.webSocketDebuggerUrl, signal, check);
      await cdp.ready;
      return cdp;
    },
  };
}

export type ChittiChrome = ReturnType<typeof chittiChrome>;
