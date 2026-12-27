import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createConnection } from "node:net";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { readEnv, root } from "./checkout.mjs";

const script = fileURLToPath(import.meta.url);
const folder = join(root, ".verify");
const logFile = join(folder, "dev.log");
const pidFile = join(folder, "dev.pid");
const STACK_LINE = /^\s+at .+:\d+:\d+\)?$/m;

const env = readEnv();
if (!env?.PORT || !env.PORT_WEB) {
  console.error("No ports yet: run `bun run setup` first.");
  process.exit(1);
}

const answers = async (url) => {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(2_000) })).ok;
  } catch {
    return false;
  }
};
const listening = (port) =>
  new Promise((done) => {
    const socket = createConnection({ port, host: "127.0.0.1" });
    socket.once("connect", () => {
      socket.destroy();
      done(true);
    });
    socket.once("error", () => done(false));
  });
const ours = () => {
  if (!existsSync(pidFile)) return null;
  const pid = Number(readFileSync(pidFile, "utf8"));
  try {
    return execFileSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8" }).includes(script)
      ? pid
      : null;
  } catch {
    return null;
  }
};

async function stop() {
  const pid = ours();
  if (pid) {
    process.kill(pid, "SIGTERM");
    for (let i = 0; i < 200 && ((await listening(env.PORT)) || (await listening(env.PORT_WEB))); i++) await sleep(50);
  }
  rmSync(pidFile, { force: true });
  return pid;
}

async function up() {
  await stop();
  for (const port of [env.PORT, env.PORT_WEB])
    if (await listening(port)) {
      console.error(`Port ${port} is taken by something \`bun run dev up\` didn't start.`);
      process.exit(1);
    }
  mkdirSync(folder, { recursive: true });
  const log = openSync(logFile, "w");
  const dev = spawn(process.execPath, [script], { cwd: root, detached: true, stdio: ["ignore", log, log] });
  writeFileSync(pidFile, String(dev.pid));
  dev.unref();
  let exited = false;
  dev.on("exit", () => {
    exited = true;
  });
  const said = () => readFileSync(logFile, "utf8");
  const deadline = Date.now() + 60_000;
  let crashedAt = null;
  while (!said().includes("chitti dev: open")) {
    if (!said().includes("chitti listening") && STACK_LINE.test(said())) crashedAt ??= Date.now();
    const crashed = exited || (crashedAt && !said().includes("chitti listening") && Date.now() - crashedAt > 3_000);
    if (crashed || Date.now() > deadline) {
      console.error(said().split("\n").slice(-30).join("\n"));
      console.error(crashed ? "The dev server crashed." : `Not ready after a minute. Log: ${logFile}`);
      await stop();
      process.exit(1);
    }
    await sleep(50);
  }
  console.log(
    said()
      .split("\n")
      .filter((line) => /^chitti (listening|dev:)/.test(line))
      .join("\n"),
  );
  console.log(`log ${logFile}, stop it with \`bun run dev stop\``);
}

async function run() {
  const childEnv = { ...env, ...process.env, PORT: env.PORT, PORT_WEB: env.PORT_WEB };
  const children = [
    spawn("bun", ["--watch", "apps/server/src/main.ts"], {
      cwd: root,
      env: childEnv,
      stdio: "inherit",
      detached: true,
    }),
    spawn("bunx", ["vite"], { cwd: `${root}/apps/web`, env: childEnv, stdio: "inherit", detached: true }),
  ];
  const stopAll = (code) => {
    for (const child of children) {
      try {
        process.kill(-child.pid, "SIGTERM");
      } catch {}
    }
    process.exit(code);
  };
  process.on("SIGINT", () => stopAll(0));
  process.on("SIGTERM", () => stopAll(0));
  for (const child of children) child.on("exit", (code) => code && stopAll(1));
  const web = `http://127.0.0.1:${env.PORT_WEB}`;
  while (!((await answers(`http://127.0.0.1:${env.PORT}/api/health`)) && (await answers(web)))) await sleep(100);
  console.log(`chitti dev: open ${web} (server :${env.PORT}, pid ${process.pid})`);
}

const action = process.argv[2];
if (action === "up") await up();
else if (action === "stop") {
  const pid = await stop();
  console.log(pid ? `stopped ${pid}` : "nothing to stop");
} else await run();
