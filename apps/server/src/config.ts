import { spawnSync } from "node:child_process";
import { realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import type { T3Options } from "./t3/t3.ts";

export type Config = {
  port: number;
  host: string;
  hostName: string;
  home: string;
  webDist: string;
  version: string;
  harness: "real" | "fake";
  manager: "opus" | "astra";
  claudeProfiles: string[];
  seed: "lab" | null;
  sharedSkills: string | null;
  secretsDir: string;
  onePasswordItem: string;
  publicUrl: string | null;
  t3Db: string;
  t3: T3Options | null;
  trustLocal: boolean;
  publicOrigin: string | null;
  access: AccessConfig | null;
};

export type AccessConfig = { issuer: string; audience: string; emails: ReadonlySet<string>; publicHost: string };

const PRODUCTION_PORT = 4870;

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const port = Number(env.PORT);
  if (!Number.isInteger(port) || port <= 0) throw new Error("PORT is not set; run `bun run setup` or set PORT");
  const home = resolve(env.CHITTI_HOME ?? join(homedir(), ".chitti"));
  const production = home === join(homedir(), ".chitti") || port === PRODUCTION_PORT;
  const trustLocal = env.CHITTI_TRUST_LOCAL === "1";
  if (trustLocal && production)
    throw new Error(
      "CHITTI_TRUST_LOCAL=1 lets every program on this Mac act as Kausthubh; production (~/.chitti, port 4870) never trusts it",
    );
  const host = env.HOST ?? "127.0.0.1";
  const publicOrigin = env.CHITTI_PUBLIC_ORIGIN?.trim() || null;
  if (
    publicOrigin &&
    !/^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(publicOrigin)
  )
    throw new Error("CHITTI_PUBLIC_ORIGIN must be an HTTPS origin with a DNS hostname and no port or path");
  if (trustLocal && publicOrigin) throw new Error("CHITTI_TRUST_LOCAL=1 cannot be used with CHITTI_PUBLIC_ORIGIN");
  const manager = env.CHITTI_MANAGER?.trim() || "opus";
  if (manager !== "opus" && manager !== "astra") throw new Error("CHITTI_MANAGER must be opus or astra");
  const primary = env.CHITTI_CLAUDE_CONFIG_DIR?.trim();
  const fallback = env.CHITTI_CLAUDE_FALLBACK_CONFIG_DIR?.trim();
  if (fallback && !primary) throw new Error("CHITTI_CLAUDE_FALLBACK_CONFIG_DIR requires CHITTI_CLAUDE_CONFIG_DIR");
  const claudeProfiles = [primary, fallback].flatMap((dir) => {
    if (!dir) return [];
    if (!isAbsolute(dir) || !statSync(dir, { throwIfNoEntry: false })?.isDirectory())
      throw new Error("Each Claude profile must be an existing absolute directory");
    return [realpathSync(dir)];
  });
  if (new Set(claudeProfiles).size !== claudeProfiles.length)
    throw new Error("Claude profiles must use distinct directories");
  const access = loadAccess(env, publicOrigin);
  if (publicOrigin && host !== "127.0.0.1") throw new Error("Public devices require HOST=127.0.0.1");
  return {
    port,
    host,
    hostName:
      env.CHITTI_HOST_NAME?.trim() ||
      (process.platform === "darwin" &&
        spawnSync("/usr/sbin/scutil", ["--get", "ComputerName"], { encoding: "utf8", timeout: 1000 }).stdout?.trim()) ||
      "Chitti",
    home,
    manager,
    claudeProfiles,
    trustLocal,
    publicOrigin,
    access,
    webDist: resolve(import.meta.dir, "../../web/dist"),
    version: env.CHITTI_VERSION ?? "dev",
    harness: env.CHITTI_HARNESS === "fake" || env.CHITTI_SEED === "lab" ? "fake" : "real",
    seed: env.CHITTI_SEED === "lab" ? "lab" : null,
    publicUrl: env.CHITTI_PUBLIC_URL?.replace(/\/+$/, "") || null,
    t3Db:
      env.CHITTI_SEED === "lab" && !env.CHITTI_T3_DB
        ? ""
        : resolve(env.CHITTI_T3_DB ?? join(homedir(), ".t3", "userdata", "statev2.sqlite")),
    t3:
      env.CHITTI_T3 === "none" || (env.CHITTI_SEED === "lab" && !env.CHITTI_T3)
        ? null
        : {
            bin: resolve(env.CHITTI_T3 ?? join(homedir(), ".local", "bin", "t3")),
            gh: env.CHITTI_GH ?? "gh",
            baseDir: env.CHITTI_T3_BASE_DIR ? resolve(env.CHITTI_T3_BASE_DIR) : null,
            dataDir: resolve(env.CHITTI_T3_BASE_DIR ?? join(homedir(), ".t3")),
            projects: resolve(env.CHITTI_PROJECTS ?? join(homedir(), "dev")),
            model: env.CHITTI_T3_MODEL ?? "auto",
          },
    onePasswordItem: production ? "op-agent-token" : "op-agent-token-dev",
    secretsDir: resolve(env.CHITTI_SECRETS ?? join(home, "secrets")),
    sharedSkills:
      env.CHITTI_SHARED_SKILLS === "none"
        ? null
        : resolve(env.CHITTI_SHARED_SKILLS ?? join(homedir(), ".agents", "skills")),
  };
}

function loadAccess(env: Record<string, string | undefined>, origin: string | null): AccessConfig | null {
  const team = env.CHITTI_ACCESS_TEAM?.trim().toLowerCase();
  const audience = env.CHITTI_ACCESS_AUD?.trim();
  const allow = env.CHITTI_ACCESS_EMAILS?.trim();
  const legacyHost = env.CHITTI_PUBLIC_HOST?.trim().toLowerCase();
  if (!team && !audience && !allow && !legacyHost) return null;
  if (!team || !audience || !allow || !origin)
    throw new Error(
      "Set CHITTI_ACCESS_TEAM, CHITTI_ACCESS_AUD, CHITTI_ACCESS_EMAILS and CHITTI_PUBLIC_ORIGIN together",
    );
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(team))
    throw new Error("CHITTI_ACCESS_TEAM must be the Cloudflare Access team name");
  const publicHost = new URL(origin).hostname;
  if (legacyHost && legacyHost !== publicHost)
    throw new Error("CHITTI_PUBLIC_HOST must match the hostname in CHITTI_PUBLIC_ORIGIN");
  const emails = new Set(allow.split(",").map((email) => email.trim().toLowerCase()));
  if ([...emails].some((email) => !/^[^\s@]+@[^\s@]+$/.test(email)))
    throw new Error("CHITTI_ACCESS_EMAILS must contain comma-separated email addresses");
  return { issuer: `https://${team}.cloudflareaccess.com`, audience, emails, publicHost };
}
