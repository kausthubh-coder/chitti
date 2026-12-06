import type { TimingRoute } from "@chitti/core/protocol";
import { createRemoteJWKSet, customFetch, jwtVerify, type RemoteJWKSetOptions } from "jose";
import type { AccessConfig } from "../config.ts";
import { isTailscaleDaemon, peerPidFromNetstat, peerPidFromSs, TAILSCALE_LOGIN } from "./whoIs.logic.ts";

export type Peer = { address: string; port: number } | null;
export type WhoIs = (req: Request, peer: Peer) => Promise<{ user: string; route: TimingRoute } | null>;

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
export const ACCESS_ASSERTION = "cf-access-jwt-assertion";

export const trustLocal: WhoIs = async (req, peer) =>
  peer && LOOPBACK.has(peer.address) ? { user: req.headers.get(TAILSCALE_LOGIN) ?? "local", route: "local" } : null;

export function cloudflareAccessWhoIs(
  config: AccessConfig,
  fetchKeys?: RemoteJWKSetOptions[typeof customFetch],
): WhoIs {
  const { issuer, audience, emails } = config;
  const keys = createRemoteJWKSet(new URL("/cdn-cgi/access/certs", issuer), {
    [customFetch]: fetchKeys,
    cooldownDuration: 1_000,
  });
  return async (req, peer) => {
    const assertion = req.headers.get(ACCESS_ASSERTION);
    if (!assertion || !peer || !LOOPBACK.has(peer.address)) return null;
    try {
      const { payload } = await jwtVerify(
        assertion,
        (header, token) => {
          if (typeof header.kid !== "string" || !header.kid) throw new Error("Access assertion has no key ID");
          return keys(header, token);
        },
        { algorithms: ["RS256"], issuer, audience, requiredClaims: ["exp", "email"] },
      );
      return typeof payload.email === "string" && emails.has(payload.email.toLowerCase())
        ? { user: payload.email, route: "access" }
        : null;
    } catch {
      return null;
    }
  };
}

export function tailscaleWhoIs(serverPort: number, isProxy: (pid: number) => Promise<boolean> = runsTailscale): WhoIs {
  return async (req, peer) => {
    const login = req.headers.get(TAILSCALE_LOGIN);
    if (!login || peer?.address !== "127.0.0.1") return null;
    const pid = await peerPid(peer.port, serverPort);
    return pid !== null && (await isProxy(pid)) ? { user: login, route: "tailscale" } : null;
  };
}

async function output(cmd: string[]) {
  const child = Bun.spawn(cmd, { stdout: "pipe", stderr: "ignore" });
  const text = await new Response(child.stdout).text();
  await child.exited;
  return text;
}

async function peerPid(clientPort: number, serverPort: number) {
  return process.platform === "darwin"
    ? peerPidFromNetstat(await output(["netstat", "-anv", "-p", "tcp"]), clientPort, serverPort)
    : peerPidFromSs(await output(["ss", "-Htnp"]), clientPort, serverPort);
}

async function runsTailscale(pid: number) {
  return isTailscaleDaemon(await output(["ps", "-o", "uid=,comm=", "-p", String(pid)]));
}
