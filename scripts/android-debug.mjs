import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { git, readEnv, root } from "./checkout.mjs";

const PHONE_PORT = 4800;
const KEEP = 3;
const NATIVE_INPUTS = [
  "bun.lock",
  "bunfig.toml",
  "package.json",
  "apps/*/package.json",
  "packages/*/package.json",
  "apps/android/app.config.ts",
  "apps/android/app.json",
  "apps/android/assets",
  "apps/android/plugins",
  "apps/android/modules/*/android",
  "apps/android/modules/*/expo-module.config.json",
  "scripts/android-debug.mjs",
];
const JAVA_HOME = process.env.JAVA_HOME ?? "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home";
const ANDROID_HOME = process.env.ANDROID_HOME ?? join(homedir(), "Library", "Android", "sdk");
const googleServices =
  process.env.ANDROID_GOOGLE_SERVICES_FILE ?? join(homedir(), ".chitti", "secrets", "google-services.json");
const env = {
  ...process.env,
  JAVA_HOME,
  ANDROID_HOME,
  NODE_ENV: "development",
  CHITTI_SERVER: `http://localhost:${PHONE_PORT}`,
};
delete env.CHITTI_RELEASE;
delete env.CHITTI_DEVICE_AUTH;

function run(command, args, cwd) {
  const { status } = spawnSync(command, args, { cwd, env, stdio: "inherit" });
  if (status !== 0) process.exit(1);
}

function nativeKey() {
  const hash = createHash("sha256");
  const listed = git(
    "ls-files",
    "-co",
    "--exclude-standard",
    "--",
    ...NATIVE_INPUTS.map((path) => `:(glob)${path}`),
    ...NATIVE_INPUTS.map((path) => `:(glob)${path}/**`),
  );
  for (const path of [...new Set(listed.split("\n"))].sort()) {
    const file = join(root, path);
    if (existsSync(file)) hash.update(path).update("\0").update(readFileSync(file)).update("\0");
  }
  if (existsSync(googleServices)) hash.update(readFileSync(googleServices));
  return hash.digest("hex").slice(0, 24);
}

const shared = process.env.CHITTI_DEBUG_APKS ?? join(homedir(), ".cache", "chitti", "debug-apks");
mkdirSync(shared, { recursive: true });
const key = nativeKey();
const apk = join(shared, `${key}.apk`);

if (existsSync(apk)) {
  const now = new Date();
  utimesSync(apk, now, now);
  console.log(`debug APK: ${apk} (built before from the same native files)`);
} else {
  const app = join(root, "apps", "android");
  run("bunx", ["expo", "prebuild", "--platform", "android", "--no-install"], app);
  run("./gradlew", ["--no-daemon", ":app:assembleDebug", "-PreactNativeArchitectures=arm64-v8a"], join(app, "android"));
  if (nativeKey() !== key) {
    console.error("A native file changed during the build. Run it again.");
    process.exit(1);
  }
  const part = `${apk}.${process.pid}`;
  const built = join(app, "android", "app", "build", "outputs", "apk", "debug", "app-debug.apk");
  copyFileSync(built, part, constants.COPYFILE_FICLONE);
  renameSync(part, apk);
  console.log(`debug APK: ${apk}`);
  const age = (name) => statSync(join(shared, name)).mtimeMs;
  const apks = readdirSync(shared).filter((name) => name.endsWith(".apk"));
  for (const old of apks.sort((a, b) => age(b) - age(a)).slice(KEEP)) rmSync(join(shared, old));
}

const serial = process.argv[2];
if (serial) {
  const adb = join(ANDROID_HOME, "platform-tools", "adb");
  const port = readEnv()?.PORT;
  if (!port) {
    console.error("No ports yet: run `bun run setup` first.");
    process.exit(1);
  }
  run(adb, ["-s", serial, "install", "-r", apk], root);
  run(adb, ["-s", serial, "reverse", `tcp:${PHONE_PORT}`, `tcp:${port}`], root);
  console.log(`installed on ${serial}: the app opens your dev server on ${port}`);
}
