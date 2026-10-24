import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { Cdp } from "./cdp.ts";
import { hostOf, matchesHost } from "./hosts.logic.ts";

export const CHROME_BIN = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

export type Target = { id: string; type: string; url: string; webSocketDebuggerUrl: string };

export function chittiChrome(opts: { port: number; profileDir: string; binary?: string; headless?: boolean }) {
  const base = `http://127.0.0.1:${opts.port}`;
  const json = async <T>(path: string, init?: RequestInit) =>
    (await (await fetch(`${base}${path}`, { ...init, signal: AbortSignal.timeout(5000) })).json()) as T;

  async function running() {
    try {
      await json("/json/version");
      return true;
    } catch {
      return false;
    }
  }

  let launching: Promise<void> | null = null;

  function launch() {
    launching ??= start().finally(() => {
      launching = null;
    });
    return launching;
  }

  async function start() {
    if (await running()) return;
    mkdirSync(opts.profileDir, { recursive: true });
    const child = spawn(
      opts.binary ?? CHROME_BIN,
      [
        `--user-data-dir=${opts.profileDir}`,
        `--remote-debugging-port=${opts.port}`,
        "--remote-allow-origins=*",
        "--no-first-run",
        "--no-default-browser-check",
        ...(opts.headless ? ["--headless=new"] : []),
        "about:blank",
      ],
      { detached: true, stdio: "ignore" },
    );
    child.unref();
    for (let i = 0; i < 240; i++) {
      if (await running()) return;
      await Bun.sleep(250);
    }
    throw new Error("Chitti's Chrome didn't start");
  }

  return {
    endpoint: base,
    launch,
    running,
    async quit() {
      const version = await json<{ webSocketDebuggerUrl: string }>("/json/version").catch(() => null);
      if (!version) return;
      const cdp = new Cdp(version.webSocketDebuggerUrl);
      await cdp.send("Browser.close").catch(() => {});
      cdp.close();
    },
    async open(url: string): Promise<Target> {
      await launch();
      return json<Target>(`/json/new?${encodeURIComponent(url)}`, { method: "PUT" });
    },
    async pages(): Promise<Target[]> {
      if (!(await running())) return [];
      return (await json<Target[]>("/json/list")).filter((t) => t.type === "page");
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
    connect: async (target: Target) => {
      const cdp = new Cdp(target.webSocketDebuggerUrl);
      await cdp.ready;
      return cdp;
    },
  };
}

export type ChittiChrome = ReturnType<typeof chittiChrome>;
