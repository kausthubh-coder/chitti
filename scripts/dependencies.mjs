import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { root } from "./checkout.mjs";

const modules = join(root, "node_modules");
export const installStamp = join(modules, ".chitti-installed");
export const skiaAndroidLibs = join(modules, "@shopify/react-native-skia/libs/android");
export const skiaAndroidPackageLibs = join(modules, "react-native-skia-android/libs");

export function dependencyStamp() {
  const workspaces = ["apps", "packages"].flatMap((dir) =>
    readdirSync(join(root, dir))
      .sort()
      .map((name) => join(dir, name, "package.json")),
  );
  const hash = createHash("sha256");
  for (const path of ["bun.lock", "bunfig.toml", "package.json", ...workspaces]) {
    const file = join(root, path);
    if (existsSync(file)) hash.update(path).update("\0").update(readFileSync(file)).update("\0");
  }
  return hash.digest("hex");
}

export function dependenciesReady(stamp = dependencyStamp()) {
  return (
    existsSync(installStamp) &&
    readFileSync(installStamp, "utf8").trim() === stamp &&
    [".bin/biome", ".bin/tsc", "@chitti/core", "expo/package.json"].every((path) => existsSync(join(modules, path))) &&
    existsSync(join(skiaAndroidLibs, "arm64-v8a", "libskia.a"))
  );
}
