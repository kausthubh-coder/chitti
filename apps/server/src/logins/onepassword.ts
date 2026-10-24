import { spawn } from "node:child_process";
import { hostOf, matchesHost } from "./hosts.logic.ts";

export type LoginItem = { id: string; title: string; host: string | null; category: string };
export type Secret = { username: string; password: string };

export interface LoginSource {
  list(): Promise<LoginItem[]>;
  secretFor(host: string): Promise<Secret | null>;
}

function run(args: string[], token: string) {
  return new Promise<{ ok: boolean; out: string }>((resolve) => {
    const p = spawn("op", args, {
      env: { ...process.env, OP_SERVICE_ACCOUNT_TOKEN: token },
      stdio: ["ignore", "pipe", "ignore"],
    });
    let out = "";
    p.stdout.on("data", (d) => {
      out += d;
    });
    p.on("error", () => resolve({ ok: false, out: "" }));
    p.on("close", (code) => resolve({ ok: code === 0, out }));
  });
}

function keychainToken() {
  return new Promise<string | null>((resolve) => {
    const p = spawn("security", ["find-generic-password", "-a", "dabot", "-s", "op-agent-token", "-w"], {
      stdio: ["ignore", "pipe", "ignore"],
    });
    let out = "";
    p.stdout.on("data", (d) => {
      out += d;
    });
    p.on("error", () => resolve(null));
    p.on("close", (code) => resolve(code === 0 && out.trim() ? out.trim() : null));
  });
}

export function onePassword(vault = "agent"): LoginSource {
  let cache: { at: number; items: LoginItem[] } | null = null;
  async function list() {
    if (cache && Date.now() - cache.at < 5 * 60_000) return cache.items;
    const token = await keychainToken();
    if (!token) return [];
    const res = await run(["item", "list", "--vault", vault, "--format", "json"], token);
    if (!res.ok) return [];
    const raw = JSON.parse(res.out) as { id: string; title: string; category: string; urls?: { href: string }[] }[];
    const items = raw.map((i) => ({
      id: i.id,
      title: i.title,
      category: i.category,
      host: hostOf(i.urls?.[0]?.href ?? i.title),
    }));
    cache = { at: Date.now(), items };
    return items;
  }
  return {
    list,
    async secretFor(host) {
      const item = (await list()).find((i) => i.category === "LOGIN" && i.host && matchesHost(i.host, host));
      if (!item) return null;
      const token = await keychainToken();
      if (!token) return null;
      const res = await run(["item", "get", item.id, "--vault", vault, "--format", "json", "--reveal"], token);
      if (!res.ok) return null;
      const fields = (JSON.parse(res.out) as { fields?: { purpose?: string; value?: string }[] }).fields ?? [];
      const username = fields.find((f) => f.purpose === "USERNAME")?.value;
      const password = fields.find((f) => f.purpose === "PASSWORD")?.value;
      return username && password ? { username, password } : null;
    },
  };
}
