import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { T3Options } from "./t3/t3.ts";

export type Config = {
  port: number;
  host: string;
  home: string;
  webDist: string;
  version: string;
  harness: "real" | "fake";
  seed: "lab" | null;
  sharedSkills: string | null;
  secretsDir: string;
  publicUrl: string | null;
  t3Db: string;
  t3: T3Options | null;
  trustLocal: boolean;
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
  const access = loadAccess(env);
  if (access && trustLocal) throw new Error("CHITTI_TRUST_LOCAL=1 cannot be used with Cloudflare Access");
  if (access && production && env.CHITTI_ACCESS_ALLOW_PRODUCTION !== "1")
    throw new Error(
      "Cloudflare Access is locked in production because bots can sign in with an email one-time PIN. Chitti device login is required before setting CHITTI_ACCESS_ALLOW_PRODUCTION=1.",
    );
  if (access && host !== "127.0.0.1") throw new Error("Cloudflare Access requires HOST=127.0.0.1");
  return {
    port,
    host,
    home,
    trustLocal,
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
            projects: resolve(env.CHITTI_PROJECTS ?? join(homedir(), "dev")),
            model: env.CHITTI_T3_MODEL ?? "claudeAgent/claude-opus-5-5",
          },
    secretsDir: resolve(env.CHITTI_SECRETS ?? join(homedir(), ".chitti", "secrets")),
    sharedSkills:
      env.CHITTI_SHARED_SKILLS === "none"
        ? null
        : resolve(env.CHITTI_SHARED_SKILLS ?? join(homedir(), ".agents", "skills")),
  };
}

function loadAccess(env: Record<string, string | undefined>): AccessConfig | null {
  const team = env.CHITTI_ACCESS_TEAM?.trim().toLowerCase();
  const audience = env.CHITTI_ACCESS_AUD?.trim();
  const allow = env.CHITTI_ACCESS_EMAILS?.trim();
  const publicHost = env.CHITTI_PUBLIC_HOST?.trim().toLowerCase();
  if (!team && !audience && !allow && !publicHost) return null;
  if (!team || !audience || !allow || !publicHost)
    throw new Error("Set CHITTI_ACCESS_TEAM, CHITTI_ACCESS_AUD, CHITTI_ACCESS_EMAILS and CHITTI_PUBLIC_HOST together");
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(team))
    throw new Error("CHITTI_ACCESS_TEAM must be the Cloudflare Access team name");
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(publicHost))
    throw new Error("CHITTI_PUBLIC_HOST must be a DNS hostname without a scheme, port or path");
  const emails = new Set(allow.split(",").map((email) => email.trim().toLowerCase()));
  if ([...emails].some((email) => !/^[^\s@]+@[^\s@]+$/.test(email)))
    throw new Error("CHITTI_ACCESS_EMAILS must contain comma-separated email addresses");
  return { issuer: `https://${team}.cloudflareaccess.com`, audience, emails, publicHost };
}
