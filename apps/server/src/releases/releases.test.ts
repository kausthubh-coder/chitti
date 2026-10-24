import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { latestAndroidRelease } from "./releases.ts";

test("the latest Android release comes from latest.json, only when its APK is there", () => {
  const home = mkdtempSync(join(tmpdir(), "chitti-releases-"));
  expect(latestAndroidRelease(home)).toBeNull();
  mkdirSync(join(home, "releases"));
  const manifest = { version: "0.2.0", versionCode: 2, file: "chitti-0.2.0.apk", bytes: 5, sha256: "a".repeat(64) };
  writeFileSync(join(home, "releases", "latest.json"), JSON.stringify(manifest));
  expect(latestAndroidRelease(home)).toBeNull();
  writeFileSync(join(home, "releases", "chitti-0.2.0.apk"), "12345");
  expect(latestAndroidRelease(home)).toEqual({ ...manifest, path: join(home, "releases", "chitti-0.2.0.apk") });
});
