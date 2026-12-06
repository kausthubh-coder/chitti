import { expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

const app = import.meta.dir;

function declaredByOurModules() {
  const modules = join(app, "modules");
  return readdirSync(modules).flatMap((name) => {
    const manifest = readFileSync(join(modules, name, "android/src/main/AndroidManifest.xml"), "utf8");
    return [...manifest.matchAll(/<uses-permission android:name="([^"]+)"/g)].map((m) => m[1]!);
  });
}

function removedByPrebuild() {
  const scratch = join(app, "../../.verify");
  mkdirSync(scratch, { recursive: true });
  const clean = mkdtempSync(join(scratch, "permissions-"));
  try {
    for (const file of ["app.json", "app.config.ts", "package.json", "plugins"])
      cpSync(join(app, file), join(clean, file), { recursive: true });
    const run = Bun.spawnSync(["bunx", "expo", "config", "--type", "introspect", "--json"], {
      cwd: clean,
      stderr: "pipe",
    });
    expect(run.exitCode).toBe(0);
    const config = JSON.parse(run.stdout.toString());
    const permissions: { $: Record<string, string> }[] =
      config._internal.modResults.android.manifest.manifest["uses-permission"];
    return permissions.filter((p) => p.$["tools:node"] === "remove").map((p) => p.$["android:name"]!);
  } finally {
    rmSync(clean, { recursive: true, force: true });
  }
}

test("the app manifest never strips a permission our native modules ask for", () => {
  const declared = declaredByOurModules();
  expect(declared).toContain("android.permission.RECORD_AUDIO");
  expect(removedByPrebuild().filter((permission) => declared.includes(permission))).toEqual([]);
}, 60_000);
