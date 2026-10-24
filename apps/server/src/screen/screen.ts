import { spawn } from "node:child_process";
import { readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const SCREEN_SHARING = { host: "127.0.0.1", port: 5900 };
export const VNC_SERVICE = "box-dashboard-vnc";
const SNAPSHOT_MS = 1200;

function run(cmd: string, args: string[]) {
  return new Promise<{ ok: boolean; out: string; err: string }>((resolve) => {
    const p = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    p.stdout.on("data", (d) => {
      out += d;
    });
    p.stderr.on("data", (d) => {
      err += d;
    });
    p.on("error", () => resolve({ ok: false, out, err }));
    p.on("close", (code) => resolve({ ok: code === 0, out, err }));
  });
}

export type VncCredential = { method: "account" | "vnc"; username: string; password: string };

export async function readVncCredential(): Promise<VncCredential | null> {
  const item = await run("security", ["find-generic-password", "-s", VNC_SERVICE, "-g"]);
  if (!item.ok) return null;
  const account = /"acct"<blob>="([^"]*)"/.exec(item.out)?.[1] ?? "";
  const line = item.err.split("\n").find((l) => l.startsWith("password: ")) ?? "";
  const hex = /^password: 0x([0-9A-F]+)/i.exec(line)?.[1];
  const password = hex ? Buffer.from(hex, "hex").toString("utf8") : /^password: "(.*)"$/.exec(line)?.[1];
  if (password === undefined) return null;
  return account === "vnc"
    ? { method: "vnc", username: "", password }
    : { method: "account", username: account, password };
}

let cached: { at: number; jpeg: Uint8Array } | null = null;
let pending: Promise<Uint8Array | null> | null = null;

export async function snapshot(): Promise<Uint8Array | null> {
  if (cached && Date.now() - cached.at < SNAPSHOT_MS) return cached.jpeg;
  pending ??= (async () => {
    const file = join(tmpdir(), `chitti-screen-${process.pid}.jpg`);
    try {
      const shot = await run("screencapture", ["-x", "-C", "-t", "jpg", file]);
      if (!shot.ok) return null;
      await run("sips", ["--resampleWidth", "1280", "-s", "formatOptions", "70", file]);
      const jpeg = new Uint8Array(await readFile(file));
      cached = { at: Date.now(), jpeg };
      return jpeg;
    } finally {
      await rm(file, { force: true });
      pending = null;
    }
  })();
  return pending;
}
