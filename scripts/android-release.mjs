import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { productionPublicUrl, root } from "./checkout.mjs";

const SECRETS = join(homedir(), ".chitti", "secrets");
const STORE = join(SECRETS, "chitti-release.keystore");
const ALIAS = "chitti";
const SERVICE = "chitti-release-keystore";
const JAVA_HOME = process.env.JAVA_HOME ?? "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home";
const ANDROID_HOME = process.env.ANDROID_HOME ?? join(homedir(), "Library", "Android", "sdk");
const env = {
  ...process.env,
  JAVA_HOME,
  ANDROID_HOME,
  NODE_ENV: "production",
  CHITTI_RELEASE: "1",
  CHITTI_PUBLIC_URL: productionPublicUrl(),
};

function keychainPassword() {
  const found = spawnSync("security", ["find-generic-password", "-a", "dabot", "-s", SERVICE, "-w"], {
    encoding: "utf8",
  });
  if (found.status === 0 && found.stdout.trim()) return found.stdout.trim();
  const password = randomBytes(24).toString("hex");
  const saved = spawnSync("security", ["-i"], {
    input: `add-generic-password -U -a dabot -s ${SERVICE} -l "Chitti Android release keystore" -w ${password}\n`,
  });
  if (saved.status !== 0) throw new Error("couldn't save the keystore password in the keychain");
  return password;
}

const password = keychainPassword();
if (!existsSync(STORE)) {
  mkdirSync(SECRETS, { recursive: true });
  execFileSync(
    join(JAVA_HOME, "bin", "keytool"),
    [
      "-genkeypair",
      "-v",
      "-keystore",
      STORE,
      "-alias",
      ALIAS,
      "-keyalg",
      "RSA",
      "-keysize",
      "2048",
      "-validity",
      "10000",
      "-storepass:env",
      "CHITTI_KS",
      "-keypass:env",
      "CHITTI_KS",
      "-dname",
      "CN=Chitti, O=Kausthubh",
    ],
    { env: { ...env, CHITTI_KS: password }, stdio: ["ignore", "ignore", "inherit"] },
  );
  console.log(`made the release keystore ${STORE}`);
}

const app = join(root, "apps", "android");
const prebuild = spawnSync("bunx", ["expo", "prebuild", "--platform", "android", "--no-install"], {
  cwd: app,
  env,
  stdio: "inherit",
});
if (prebuild.status !== 0) process.exit(1);
const gradle = spawnSync(
  "./gradlew",
  ["--no-daemon", ":app:assembleRelease", `-PreactNativeArchitectures=${process.env.CHITTI_ABIS ?? "arm64-v8a"}`],
  {
    cwd: join(app, "android"),
    env: {
      ...env,
      ORG_GRADLE_PROJECT_CHITTI_RELEASE_STORE_FILE: STORE,
      ORG_GRADLE_PROJECT_CHITTI_RELEASE_STORE_PASSWORD: password,
      ORG_GRADLE_PROJECT_CHITTI_RELEASE_KEY_ALIAS: ALIAS,
      ORG_GRADLE_PROJECT_CHITTI_RELEASE_KEY_PASSWORD: password,
    },
    stdio: "inherit",
  },
);
if (gradle.status !== 0) process.exit(1);
const { version, android } = JSON.parse(readFileSync(join(app, "app.json"), "utf8")).expo;
const built = join(app, "android", "app", "build", "outputs", "apk", "release", "app-release.apk");
const outDir = process.env.CHITTI_RELEASES ?? join(homedir(), ".chitti", "releases");
mkdirSync(outDir, { recursive: true });
const out = join(outDir, `chitti-${version}.apk`);
copyFileSync(built, out);
const verify = spawnSync(join(ANDROID_HOME, "build-tools", "36.0.0", "apksigner"), ["verify", "--print-certs", out], {
  encoding: "utf8",
  env,
});
console.log(
  verify.stdout
    .split("\n")
    .filter((l) => /Signer #1 certificate (DN|SHA-256)/.test(l))
    .join("\n"),
);
const manifest = {
  version,
  versionCode: android.versionCode,
  file: `chitti-${version}.apk`,
  bytes: statSync(out).size,
  sha256: createHash("sha256").update(readFileSync(out)).digest("hex"),
};
writeFileSync(join(outDir, "latest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`release APK: ${out} (versionCode ${manifest.versionCode}, sha256 ${manifest.sha256})`);
