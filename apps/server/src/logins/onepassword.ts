import { spawn } from "node:child_process";
import { hostOf, pickLogin } from "./hosts.logic.ts";

export type LoginItem = { id: string; title: string; host: string | null; hosts: string[]; category: string };
export type Secret = { username: string; password: string };
export type SecretResult = { secret: Secret } | { error: string };

export interface LoginSource {
  list(): Promise<LoginItem[]>;
  secretFor(host: string, title: string | null): Promise<SecretResult>;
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
    const items = raw.map((i) => {
      const hosts = (i.urls?.length ? i.urls.map((u) => hostOf(u.href)) : [hostOf(i.title)]).filter((h): h is string =>
        Boolean(h),
      );
      return { id: i.id, title: i.title, category: i.category, host: hosts[0] ?? null, hosts };
    });
    cache = { at: Date.now(), items };
    return items;
  }
  return {
    list,
    async secretFor(host, title) {
      const items = await list();
      if (!items.length) return { error: "1Password isn't reachable from Chitti" };
      const picked = pickLogin(items, host, title);
      if ("error" in picked) return picked;
      const token = await keychainToken();
      if (!token) return { error: "1Password isn't reachable from Chitti" };
      const res = await run(["item", "get", picked.item.id, "--vault", vault, "--format", "json", "--reveal"], token);
      if (!res.ok) return { error: `1Password didn't open "${picked.item.title}"` };
      const fields = (JSON.parse(res.out) as { fields?: { purpose?: string; value?: string }[] }).fields ?? [];
      const username = fields.find((f) => f.purpose === "USERNAME")?.value ?? "";
      const password = fields.find((f) => f.purpose === "PASSWORD")?.value;
      return password ? { secret: { username, password } } : { error: `"${picked.item.title}" has no password` };
    },
  };
}

export async function vaultSecret(title: string, vault = "agent"): Promise<string | null> {
  const token = await keychainToken();
  if (!token) return null;
  const res = await run(["item", "get", title, "--vault", vault, "--format", "json", "--reveal"], token);
  if (!res.ok) return null;
  const fields = (JSON.parse(res.out) as { fields?: { purpose?: string; id?: string; value?: string }[] }).fields ?? [];
  const value = fields.find((f) => f.purpose === "PASSWORD" || f.id === "credential" || f.id === "password")?.value;
  return value?.trim() || null;
}
