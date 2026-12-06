import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createConnection, createServer } from "node:net";
import { dirname, join, relative } from "node:path";
import { otherCheckouts, PRODUCTION_PORT, readEnv, root, writeEnv } from "./checkout.mjs";
import {
  dependenciesReady,
  dependencyStamp,
  installStamp,
  skiaAndroidLibrariesReady,
  skiaAndroidLibs,
  skiaAndroidPackageLibs,
} from "./dependencies.mjs";

const log = (verb, msg) => console.log(`${verb.padEnd(9)} ${msg}`);
const stop = (msg) => {
  console.error(`FAIL      ${msg}`);
  process.exit(1);
};

const claudeSkills = join(root, ".claude", "skills");
if (!existsSync(claudeSkills)) {
  mkdirSync(join(root, ".claude"), { recursive: true });
  symlinkSync("../.agents/skills", claudeSkills, "junction");
  log("linked", ".claude/skills -> .agents/skills");
}

const stamp = dependencyStamp();
if (!dependenciesReady(stamp)) {
  log("install", "bun install --frozen-lockfile --ignore-scripts");
  const installed = spawnSync("bun", ["install", "--frozen-lockfile", "--ignore-scripts"], {
    cwd: root,
    stdio: "inherit",
  });
  if (installed.status !== 0) stop("bun install failed");
  if (!skiaAndroidLibrariesReady(skiaAndroidLibs)) {
    if (!skiaAndroidLibrariesReady(skiaAndroidPackageLibs)) stop("Skia's Android package is missing required archives");
    rmSync(skiaAndroidLibs, { recursive: true, force: true });
    mkdirSync(dirname(skiaAndroidLibs), { recursive: true });
    if (process.platform === "win32") symlinkSync(skiaAndroidPackageLibs, skiaAndroidLibs, "junction");
    else symlinkSync(relative(dirname(skiaAndroidLibs), skiaAndroidPackageLibs), skiaAndroidLibs, "dir");
  }
  writeFileSync(installStamp, `${stamp}\n`);
}

const SLOTS = 200;
const CHROME_UNSAFE_PORTS = [5060, 5061];
const taken = new Set([
  PRODUCTION_PORT,
  ...CHROME_UNSAFE_PORTS,
  ...otherCheckouts().flatMap((dir) => {
    const env = readEnv(dir);
    return [Number(env?.PORT), Number(env?.PORT_WEB)].filter(Boolean);
  }),
]);
const listening = (port, host) =>
  new Promise((done) => {
    const socket = createConnection({ port, host });
    socket.once("connect", () => {
      socket.destroy();
      done(true);
    });
    socket.once("error", () => done(false));
  });
const bindable = (port) =>
  new Promise((done) => {
    const server = createServer();
    server.once("error", () => done(false));
    server.listen(port, "127.0.0.1", () => server.close(() => done(true)));
  });
const free = async (port) =>
  !taken.has(port) &&
  !(await listening(port, "127.0.0.1")) &&
  !(await listening(port, "::1")) &&
  (await bindable(port));

const env = readEnv() ?? {};
const kept = env.PORT && env.PORT_WEB && !taken.has(Number(env.PORT)) && !taken.has(Number(env.PORT_WEB));
if (!kept) {
  const start = createHash("sha256").update(root).digest().readUInt32BE(0) % SLOTS;
  let chosen = null;
  for (let i = 0; i < SLOTS && !chosen; i++) {
    const slot = (start + i) % SLOTS;
    const candidate = { PORT: 4900 + slot, PORT_WEB: 5300 + slot };
    if ((await free(candidate.PORT)) && (await free(candidate.PORT_WEB))) chosen = candidate;
  }
  if (!chosen) stop("no free pair of ports in 4900-5099 and 5300-5499");
  writeEnv(chosen);
  log("ports", `server ${chosen.PORT}, web ${chosen.PORT_WEB}`);
}

const current = readEnv();
const defaults = { CHITTI_HOME: join(root, ".chitti-dev"), CHITTI_HARNESS: "real", CHITTI_TRUST_LOCAL: "1" };
const missing = Object.fromEntries(Object.entries(defaults).filter(([k]) => !current[k]));
if (Object.keys(missing).length) {
  writeEnv(missing);
  log("wrote", `${Object.keys(missing).join(", ")} to .env.local`);
}
mkdirSync(readEnv().CHITTI_HOME, { recursive: true });

const doctor = spawnSync(process.execPath, [join(root, "scripts", "doctor.mjs")], { stdio: "inherit" });
process.exit(doctor.status ?? 1);
