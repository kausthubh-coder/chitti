import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const SAFE_POINT_LIMIT_MS = 30 * 60_000;
const ASK_EVERY_MS = 2000;
const NO_ANSWER_LIMIT_MS = 60_000;
const EARLIER_DEPLOY_LIMIT_MS = 5 * 60_000;

const runIn = (cwd) => (cmd, args) => {
  const { status } = spawnSync(cmd, args, { cwd, stdio: "inherit" });
  if (status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed`);
};

const BUILD = [
  ["bun", ["install", "--frozen-lockfile"]],
  ["bun", ["run", "build"]],
];

export function prepareVersion(home, remote, ref, stillMine, build = BUILD) {
  const store = join(home, "app");
  const run = runIn(home);
  if (!existsSync(join(store, ".git"))) run("git", ["clone", "-q", "--no-checkout", remote, store]);
  run("git", ["-C", store, "fetch", "-q", "origin"]);
  const sha = execFileSync("git", ["-C", store, "rev-parse", "--short", ref], { encoding: "utf8" }).trim();
  const folder = join(home, "versions", sha);
  const built = join(folder, ".built");
  if (existsSync(built)) return { sha, folder };
  removeVersion(home, sha);
  run("git", ["-C", store, "worktree", "add", "-q", "--detach", folder, sha]);
  for (const [cmd, args] of build) {
    stillMine();
    runIn(folder)(cmd, args);
  }
  writeFileSync(built, "");
  return { sha, folder };
}

function removeVersion(home, sha) {
  rmSync(join(home, "versions", sha), { recursive: true, force: true });
  spawnSync("git", ["-C", join(home, "app"), "worktree", "prune"], { stdio: "ignore" });
}

export function pruneVersions(home, keep) {
  for (const sha of readdirSync(join(home, "versions"))) if (!keep.includes(sha)) removeVersion(home, sha);
}

const isRunning = (pid) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

export async function claimDeploy(home, ref, { pid = process.pid, sleep, now = Date.now }) {
  const file = join(home, "deploying");
  const [before] = existsSync(file) ? readFileSync(file, "utf8").split(" ") : [];
  const mine = `${pid} ${now()} ${ref}`;
  writeFileSync(file, mine);
  const stillMine = () => {
    if (readFileSync(file, "utf8") !== mine) throw new Error("a newer deploy took over; this one stopped");
  };
  const limit = now() + EARLIER_DEPLOY_LIMIT_MS;
  while (before && Number(before) !== pid && isRunning(Number(before)) && now() < limit) {
    stillMine();
    await sleep(500);
  }
  return { stillMine, release: () => readFileSync(file, "utf8") === mine && rmSync(file) };
}

const REFUSALS = {
  401: "the running Chitti doesn't accept the token in its t3-mcp-token file",
  403: "the running Chitti's access rules don't let this Mac ask (`privateIngressRoute` in http/server.ts)",
  404: "the running Chitti is from before safe points. Wait until `status` shows nobody in busy, then deploy with --now",
};

export async function waitForSafePoint({ ask, stillMine, say, sleep, now = Date.now }) {
  const started = now();
  let answered = started;
  let said = "";
  while (true) {
    stillMine();
    const answer = await ask();
    if (answer?.refused)
      throw new Error(
        `asking for a safe point got ${answer.refused}: ${REFUSALS[answer.refused] ?? "read the server's log"}. The running version is untouched`,
      );
    if (answer) answered = now();
    if (answer?.ready) return;
    if (!answer && now() - answered >= NO_ANSWER_LIMIT_MS) return;
    const waitingFor = answer ? answer.waitingFor.join(", ") : "Chitti to answer";
    if (now() - started >= SAFE_POINT_LIMIT_MS)
      throw new Error(
        `no safe point in 30 minutes: ${waitingFor}. The running version is untouched; deploy again later`,
      );
    if (waitingFor !== said) say(`waiting: ${waitingFor}`);
    said = waitingFor;
    await sleep(ASK_EVERY_MS);
  }
}
