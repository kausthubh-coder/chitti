import { homedir } from "node:os";
import { join, resolve } from "node:path";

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
  chromePort: number;
  publicUrl: string | null;
  t3Db: string;
};

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const port = Number(env.PORT);
  if (!Number.isInteger(port) || port <= 0) throw new Error("PORT is not set; run `bun run setup` or set PORT");
  return {
    port,
    host: env.HOST ?? "127.0.0.1",
    home: resolve(env.CHITTI_HOME ?? join(homedir(), ".chitti")),
    webDist: resolve(import.meta.dir, "../../web/dist"),
    version: env.CHITTI_VERSION ?? "dev",
    harness: env.CHITTI_HARNESS === "fake" || env.CHITTI_SEED === "lab" ? "fake" : "real",
    seed: env.CHITTI_SEED === "lab" ? "lab" : null,
    chromePort: Number(env.CHITTI_CHROME_PORT) || port + 10_000,
    publicUrl: env.CHITTI_PUBLIC_URL?.replace(/\/+$/, "") || null,
    t3Db:
      env.CHITTI_SEED === "lab" && !env.CHITTI_T3_DB
        ? ""
        : resolve(env.CHITTI_T3_DB ?? join(homedir(), ".t3", "userdata", "statev2.sqlite")),
    secretsDir: resolve(env.CHITTI_SECRETS ?? join(homedir(), ".chitti", "secrets")),
    sharedSkills:
      env.CHITTI_SHARED_SKILLS === "none"
        ? null
        : resolve(env.CHITTI_SHARED_SKILLS ?? join(homedir(), ".agents", "skills")),
  };
}
