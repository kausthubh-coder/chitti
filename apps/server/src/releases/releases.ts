import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

export const AndroidRelease = z.object({
  version: z.string(),
  versionCode: z.number().int(),
  file: z.string(),
  bytes: z.number().int(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});

export function latestAndroidRelease(home: string) {
  const manifest = join(home, "releases", "latest.json");
  if (!existsSync(manifest)) return null;
  const release = AndroidRelease.safeParse(JSON.parse(readFileSync(manifest, "utf8")));
  if (!release.success) return null;
  const path = join(home, "releases", release.data.file);
  return existsSync(path) ? { ...release.data, path } : null;
}
