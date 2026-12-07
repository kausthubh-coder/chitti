import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  git,
  inCloud,
  mainCheckout,
  otherCheckouts,
  PRODUCTION_HOME,
  PRODUCTION_PORT,
  readEnv,
  root,
  samePath,
} from "./checkout.mjs";
import { dependenciesReady } from "./dependencies.mjs";

let failed = 0;
const ok = (msg) => console.log(`ok    ${msg}`);
const warn = (msg) => console.log(`warn  ${msg}`);
const fail = (msg, fix) => {
  failed++;
  console.log(`FAIL  ${msg}: ${fix}`);
};
const SETUP = "run `bun run setup`";
const run = (cmd, args) => spawnSync(cmd, args, { encoding: "utf8", timeout: 15000 });

if (inCloud) ok("cloud clone: no main checkout, no harness sign-ins here");
else if (samePath(mainCheckout(), root)) warn("this is the main checkout; work in a worktree (worktree-chitti skill)");
else ok(`worktree; the main checkout is ${mainCheckout()} (never edit it)`);

existsSync(join(root, ".claude", "skills")) ? ok(".claude/skills is linked") : fail(".claude/skills is missing", SETUP);

dependenciesReady()
  ? ok("dependencies match the manifests and lockfile")
  : fail("dependencies missing or stale", SETUP);

const env = readEnv();
if (!env) fail(".env.local is missing", SETUP);
else {
  const clash = otherCheckouts().find((dir) => {
    const theirs = readEnv(dir);
    return theirs && (theirs.PORT === env.PORT || theirs.PORT_WEB === env.PORT_WEB);
  });
  if (!env.PORT || !env.PORT_WEB) fail("PORT or PORT_WEB missing from .env.local", SETUP);
  else if (Number(env.PORT) === PRODUCTION_PORT) fail(`PORT is the production port ${PRODUCTION_PORT}`, SETUP);
  else if (clash) fail(`ports clash with ${clash}`, `delete PORT and PORT_WEB from .env.local, then ${SETUP}`);
  else ok(`ports: server ${env.PORT}, web ${env.PORT_WEB}`);
  const home = env.CHITTI_HOME ? resolve(root, env.CHITTI_HOME) : null;
  if (!home) fail("CHITTI_HOME missing from .env.local", SETUP);
  else if (samePath(home, PRODUCTION_HOME)) fail("CHITTI_HOME is the production data folder ~/.chitti", SETUP);
  else ok(`data: ${home}`);
  if (env.CHITTI_SECRETS && samePath(resolve(root, env.CHITTI_SECRETS), join(PRODUCTION_HOME, "secrets")))
    fail("CHITTI_SECRETS is production's ~/.chitti/secrets", "remove CHITTI_SECRETS from .env.local");
  if (env.CHITTI_TRUST_LOCAL !== "1")
    fail("CHITTI_TRUST_LOCAL=1 missing from .env.local, so dev answers no one on this Mac", SETUP);
  else ok("dev trusts every program on this Mac as Kausthubh (production answers only through Tailscale)");
  ok(`harnesses: ${env.CHITTI_HARNESS ?? "real"} (set CHITTI_HARNESS=fake in .env.local to spend no model usage)`);
}

if (process.platform === "darwin") {
  const status = run("tailscale", ["status", "--json"]);
  let self;
  try {
    if (status.status === 0) self = JSON.parse(status.stdout).Self;
  } catch {}
  if (self?.Tags?.includes("tag:mac-mini")) ok("this Mac has Tailscale tag:mac-mini");
  else
    fail(
      "could not verify Tailscale tag:mac-mini on this Mac",
      "connect Tailscale, apply tag:mac-mini to this Mac in the Tailscale admin console, then rerun `bun run doctor`",
    );
}

if (!inCloud) {
  const codex = run("codex", ["login", "status"]);
  /Logged in/.test(`${codex.stdout}${codex.stderr}`)
    ? ok("codex is signed in")
    : fail("codex is not signed in", "ask Kausthubh; Codex uses his friend's ChatGPT plan");
  const claude = run("claude", ["auth", "status"]);
  /"loggedIn": true/.test(claude.stdout)
    ? ok("claude is signed in")
    : fail("claude is not signed in", "`claude auth login`");
  try {
    const res = await fetch(`http://127.0.0.1:${PRODUCTION_PORT}/api/health`, { signal: AbortSignal.timeout(2000) });
    const body = await res.json();
    ok(`production service answers on :${PRODUCTION_PORT} (version ${body.version})`);
  } catch {
    warn(`production service isn't answering on :${PRODUCTION_PORT} (fine before the first ship)`);
  }
}

let behind = "unknown";
try {
  behind = git("rev-list", "--count", "HEAD..origin/main");
  Number(behind) > 0
    ? warn(`${behind} commits behind the local origin/main ref`)
    : ok("up to date with the local origin/main ref");
} catch {
  warn("couldn't compare with origin/main");
}

const where = env ? `server :${env.PORT}, web :${env.PORT_WEB}` : "no ports";
console.log(
  failed
    ? `\nchitti: ${failed} problem(s); fix the FAIL lines above. ${where}.`
    : `\nchitti: ready. ${where}, ${behind} behind origin/main.`,
);
process.exit(failed ? 1 : 0);
