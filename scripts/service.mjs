import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { git, PRODUCTION_HOME, PRODUCTION_PORT, productionPublicUrl } from "./checkout.mjs";
import { withChittiMcp } from "./codexConfig.mjs";
import { claimDeploy, prepareVersion, pruneVersions, waitForSafePoint } from "./release.mjs";
import { t3McpStatus } from "./t3McpStatus.mjs";

const LABEL = "box.chitti";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PLIST = join(homedir(), "Library", "LaunchAgents", `${LABEL}.plist`);
const LOG = join(homedir(), "box", "logs", "chitti.log");
const PATH = `/opt/homebrew/bin:/usr/local/bin:${homedir()}/.local/bin:/usr/bin:/bin:/usr/sbin:/sbin`;
const uid = execFileSync("id", ["-u"], { encoding: "utf8" }).trim();
const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { stdio: "inherit", ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed`);
};
const health = async () => {
  try {
    return await (
      await fetch(`http://127.0.0.1:${PRODUCTION_PORT}/api/health`, { signal: AbortSignal.timeout(2000) })
    ).json();
  } catch {
    return null;
  }
};

export function plist(sha, folder, publicUrl = productionPublicUrl()) {
  const env = {
    PATH,
    PORT: String(PRODUCTION_PORT),
    HOST: "127.0.0.1",
    CHITTI_HOME: PRODUCTION_HOME,
    CHITTI_VERSION: sha,
    CHITTI_HARNESS: "real",
    CHITTI_PUBLIC_URL: publicUrl,
    CHITTI_PUBLIC_ORIGIN: "https://chitti.kausthubh2007.workers.dev",
  };
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key><array><string>/opt/homebrew/bin/bun</string><string>apps/server/src/main.ts</string></array>
  <key>WorkingDirectory</key><string>${folder}</string>
  <key>EnvironmentVariables</key><dict>
${Object.entries(env)
  .map(([k, v]) => `    <key>${k}</key><string>${v}</string>`)
  .join("\n")}
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>ExitTimeOut</key><integer>30</integer>
  <key>StandardOutPath</key><string>${LOG}</string>
  <key>StandardErrorPath</key><string>${LOG}</string>
</dict>
</plist>
`;
}

async function askForSafePoint() {
  const token = readFileSync(join(PRODUCTION_HOME, "t3-mcp-token"), "utf8").trim();
  const response = await fetch(`http://127.0.0.1:${PRODUCTION_PORT}/api/restart`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(5000),
  }).catch(() => null);
  if (!response) return null;
  return response.ok ? response.json() : { refused: response.status };
}

async function deploy(ref, now) {
  const publicUrl = productionPublicUrl();
  const remote = git("remote", "get-url", "origin");
  mkdirSync(PRODUCTION_HOME, { recursive: true });
  mkdirSync(join(homedir(), "box", "logs"), { recursive: true });
  const { stillMine, release } = await claimDeploy(PRODUCTION_HOME, ref, { sleep });
  process.on("exit", release);
  const { sha, folder } = prepareVersion(PRODUCTION_HOME, remote, ref, stillMine);
  const previous = existsSync(join(PRODUCTION_HOME, "release"))
    ? readFileSync(join(PRODUCTION_HOME, "release"), "utf8").trim()
    : null;
  if (!now && existsSync(PLIST)) await waitForSafePoint({ ask: askForSafePoint, stillMine, say: console.log, sleep });
  stillMine();
  writeFileSync(PLIST, plist(sha, folder, publicUrl));
  spawnSync("launchctl", ["bootout", `gui/${uid}/${LABEL}`], { stdio: "ignore" });
  const loaded = () => spawnSync("launchctl", ["print", `gui/${uid}/${LABEL}`], { stdio: "ignore" }).status === 0;
  for (let i = 0; i < 140 && (loaded() || (await health())); i++) await sleep(250);
  for (let attempt = 1; ; attempt++) {
    const r = spawnSync("launchctl", ["bootstrap", `gui/${uid}`, PLIST], { encoding: "utf8" });
    if (r.status === 0) break;
    if (attempt === 5) throw new Error(`launchctl bootstrap failed: ${(r.stderr || r.stdout).trim()}`);
    await sleep(1000);
  }
  for (let i = 0; i < 80; i++) {
    const h = await health();
    if (h?.version === sha) {
      writeFileSync(join(PRODUCTION_HOME, "release"), `${sha}\n`);
      pruneVersions(PRODUCTION_HOME, [sha, previous]);
      console.log(`deployed ${sha} (was ${previous ?? "nothing"}); healthy on :${PRODUCTION_PORT}`);
      connectCodingAgents();
      return;
    }
    await sleep(500);
  }
  throw new Error(`the service didn't report ${sha}; read ${LOG}`);
}

function connectCodingAgents() {
  const url = `http://127.0.0.1:${PRODUCTION_PORT}/mcp/t3`;
  const token = readFileSync(join(PRODUCTION_HOME, "t3-mcp-token"), "utf8").trim();
  spawnSync("claude", ["mcp", "remove", "--scope", "user", "chitti"], { stdio: "ignore" });
  run("claude", [
    "mcp",
    "add-json",
    "--scope",
    "user",
    "chitti",
    JSON.stringify({
      type: "http",
      url,
      headers: { Authorization: `Bearer ${token}`, "X-T3-Thread": `\${T3CODE_THREAD_ID:-}` },
    }),
  ]);
  const codexConfig = join(homedir(), ".codex", "config.toml");
  const before = existsSync(codexConfig) ? readFileSync(codexConfig, "utf8") : "";
  const after = withChittiMcp(before, url, token);
  if (after !== before) writeFileSync(codexConfig, after);
  console.log(`Claude Code and Codex reach Chitti's CTO at ${url}`);
}

function serve() {
  const out = [];
  const target = `http://127.0.0.1:${PRODUCTION_PORT}`;
  for (const args of [
    ["--service=svc:chitti", "--http=80", target],
    ["--service=svc:chitti", "--https=443", target],
    ["--https=8443", target],
  ]) {
    const r = spawnSync("tailscale", ["serve", "--bg", ...args], { encoding: "utf8" });
    out.push(`${args.slice(0, -1).join(" ")}: ${r.status === 0 ? "ok" : (r.stderr || r.stdout).trim()}`);
  }
  console.log(out.join("\n"));
}

function tunnel(host) {
  const hostname = host?.trim().toLowerCase();
  const team = process.env.CHITTI_ACCESS_TEAM?.trim().toLowerCase();
  const audience = process.env.CHITTI_ACCESS_AUD?.trim();
  if (!hostname || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(hostname)) {
    console.error("usage: node scripts/service.mjs tunnel <public-host> (or set CHITTI_PUBLIC_HOST)");
    process.exit(2);
  }
  if (!team || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(team) || !audience) {
    console.error("Set CHITTI_ACCESS_TEAM to the team name and CHITTI_ACCESS_AUD to the Access app's Audience tag.");
    process.exit(2);
  }
  console.error(
    "Use one identity provider on the Access app. Turn off email one-time PIN and set a short session duration (one hour or less).\nSet CHITTI_PUBLIC_ORIGIN on Chitti to require a device passkey on this host.",
  );
  console.log(`ingress:
  - hostname: ${JSON.stringify(hostname)}
    service: http://127.0.0.1:${PRODUCTION_PORT}
    originRequest:
      httpHostHeader: ${JSON.stringify(hostname)}
      access:
        required: true
        teamName: ${JSON.stringify(team)}
        audTag:
          - ${JSON.stringify(audience)}
  - service: http_status:404`);
}

async function deployWorker() {
  const token = process.env.CLOUDFLARE_API_TOKEN?.trim();
  const account = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  if (!token || !account || !/^[a-f0-9]{32}$/i.test(account)) {
    console.error("Set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID before uploading the Worker.");
    process.exitCode = 2;
    return;
  }
  const worker = (name) => readFileSync(fileURLToPath(new URL(`../deploy/cloudflare/worker/${name}`, import.meta.url)));
  const form = new FormData();
  form.set("metadata", new Blob([worker("metadata.json")], { type: "application/json" }), "metadata.json");
  form.set("index.js", new Blob([worker("index.js")], { type: "application/javascript+module" }), "index.js");
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/workers/scripts/chitti`, {
    method: "PUT",
    headers: { authorization: `Bearer ${token}` },
    body: form,
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  }).catch(() => null);
  if (!response?.ok || !(await response.json().catch(() => null))?.success) {
    console.error(
      response
        ? `Cloudflare did not upload Worker chitti (HTTP ${response.status}).`
        : "Couldn't reach the Cloudflare upload API.",
    );
    process.exitCode = 1;
    return;
  }
  console.log("Uploaded Cloudflare Worker chitti.");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, arg] = process.argv.slice(2);
  if (command === "deploy") await deploy(arg && arg !== "--now" ? arg : "origin/main", process.argv.includes("--now"));
  else if (command === "serve") serve();
  else if (command === "tunnel") tunnel(arg ?? process.env.CHITTI_PUBLIC_HOST);
  else if (command === "worker-deploy") await deployWorker();
  else if (command === "connect") connectCodingAgents();
  else if (command === "status") {
    const tokenPath = join(PRODUCTION_HOME, "t3-mcp-token");
    const token = existsSync(tokenPath) ? readFileSync(tokenPath, "utf8").trim() : null;
    console.log(
      JSON.stringify(
        {
          health: await health(),
          t3Mcp: await t3McpStatus(`http://127.0.0.1:${PRODUCTION_PORT}`, token),
          release: existsSync(join(PRODUCTION_HOME, "release"))
            ? readFileSync(join(PRODUCTION_HOME, "release"), "utf8").trim()
            : null,
          plist: existsSync(PLIST),
        },
        null,
        2,
      ),
    );
  } else {
    console.error(
      "usage: node scripts/service.mjs deploy [ref] | serve | tunnel [public-host] | worker-deploy | connect | status",
    );
    process.exit(2);
  }
}
