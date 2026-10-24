import { spawn } from "node:child_process";
import { readEnv, root } from "./checkout.mjs";

const env = readEnv();
if (!env?.PORT || !env.PORT_WEB) {
  console.error("No ports yet: run `bun run setup` first.");
  process.exit(1);
}
const childEnv = { ...env, ...process.env, PORT: env.PORT, PORT_WEB: env.PORT_WEB };
const children = [
  spawn("bun", ["--watch", "apps/server/src/main.ts"], { cwd: root, env: childEnv, stdio: "inherit", detached: true }),
  spawn("bunx", ["vite"], { cwd: `${root}/apps/web`, env: childEnv, stdio: "inherit", detached: true }),
];
console.log(`chitti dev: open http://127.0.0.1:${env.PORT_WEB} (server :${env.PORT}, pid ${process.pid})`);
const stopAll = () => {
  for (const child of children) {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {}
  }
  process.exit(0);
};
process.on("SIGINT", stopAll);
process.on("SIGTERM", stopAll);
for (const child of children) child.on("exit", (code) => code && stopAll());
