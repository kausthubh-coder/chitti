import { homedir } from "node:os";
import { join } from "node:path";
import type { Subscription } from "@chitti/core/protocol";
import { subscriptionsOf } from "@chitti/core/subscriptions.logic";
import { type Chitti, createChitti } from "./app.ts";
import { codexVoice } from "./calls/codexVoice.ts";
import { elevenLabsKey } from "./calls/elevenLabsKey.ts";
import { elevenLabsVoice } from "./calls/elevenLabsVoice.ts";
import type { Voice } from "./calls/voice.ts";
import { createVoices } from "./calls/voices.ts";
import { loadConfig } from "./config.ts";
import { composioFromSecrets } from "./connections/composio.ts";
import { watchAccounts } from "./connections/health.ts";
import { labComposio } from "./connections/labComposio.ts";
import { invalidateConnections } from "./connections/view.ts";
import { openDeviceStore } from "./devices/deviceStore.ts";
import { ClaudeHarness } from "./harness/claude/claudeHarness.ts";
import { scriptReadDenials } from "./harness/claude/scriptSandbox.logic.ts";
import { CodexHarness } from "./harness/codex/codexHarness.ts";
import { prepareCodexHome } from "./harness/codex/codexHome.ts";
import { FakeHarness } from "./harness/fakeHarness.ts";
import type { Harness } from "./harness/harness.ts";
import { startHttp } from "./http/server.ts";
import { cloudflareAccessWhoIs, tailscaleWhoIs, trustLocal } from "./http/whoIs.ts";
import { labVault } from "./logins/fakeOp.ts";
import { keychainSecret } from "./logins/keychain.ts";
import { keychainKey, passkeyStore } from "./logins/passkeys.ts";
import { onePassword } from "./logins/vault.ts";
import { cloudAccess } from "./pages/cloudFiles.ts";
import { kriyanAuth, kriyanMcp } from "./planner/kriyan.ts";
import { fcmFromFile } from "./push/fcm.ts";
import { startPush } from "./push/push.ts";
import { createScheduler } from "./scheduler/scheduler.ts";
import { LAB_LIMITS, seedLab, seedUsage } from "./seed/lab.ts";
import { labMaps } from "./seed/labMaps.ts";
import { connectLabMcp } from "./seed/labMcp.ts";
import { labThreads } from "./seed/labThreads.ts";

const config = loadConfig();
const SAYS_WHEN = /^\d{4}-\d\d-\d\dT/;
const report = (line: string) =>
  line && console.error(`[chitti] ${SAYS_WHEN.test(line) ? "" : `${new Date().toISOString()} `}${line}`);
const loginFolders = new Set<string>();
const denyRead = () =>
  scriptReadDenials({
    chittiHome: config.home,
    secretsDir: config.secretsDir,
    userHome: homedir(),
    loginFolders: [...loginFolders],
  });
const botsCodex =
  config.harness === "fake" ? null : prepareCodexHome(join(config.home, "codex"), homedir(), undefined, denyRead);
if (botsCodex && !botsCodex.computerUse)
  report("bots' Codex has no computer use: ChatGPT's unified-computer-use plugin isn't in ~/.codex/plugins/cache");
const openHarness = ({ id, harness, folder }: Subscription) => {
  if (!botsCodex) return new FakeHarness(harness, 400);
  if (folder) loginFolders.add(folder);
  if (harness === "claude") return new ClaudeHarness(report, botsCodex.cuaRepl, folder, denyRead);
  const home = folder ? prepareCodexHome(join(config.home, "logins", id), homedir(), folder, denyRead) : botsCodex;
  return new CodexHarness(report, undefined, home);
};
const harnesses: Record<string, Harness> = {};
const elevenLabsSecret = keychainSecret(config.elevenLabsItem, "Chitti ElevenLabs key");
const elevenLabs = elevenLabsVoice(elevenLabsSecret);
const codexVoices = new WeakMap<CodexHarness, Voice>();
const callVoices = () => {
  const logins = subscriptionsOf(chitti.log.state()).flatMap(({ id, name }) => {
    const codex = harnesses[id];
    if (!(codex instanceof CodexHarness)) return [];
    const voice = codexVoices.get(codex) ?? codexVoice(name, codex);
    codexVoices.set(codex, voice);
    return [voice];
  });
  return [...logins, elevenLabs];
};
const cloudFilesKey =
  process.platform === "darwin" && config.seed !== "lab"
    ? await keychainSecret(config.cloudFilesItem, "Chitti files in Cloudflare R2")
        .read()
        .catch(() => null)
    : null;
if (!cloudFilesKey) report("files stay on this Mac: no Cloudflare R2 key is saved");
const kriyanSignIn = kriyanAuth({ file: join(config.home, "kriyan-oauth.json") });
const devices = config.publicOrigin
  ? openDeviceStore(join(config.home, "device-auth.sqlite"), new URL(config.publicOrigin).hostname)
  : null;
const accounts = config.seed === "lab" ? labComposio() : composioFromSecrets(config.secretsDir);
const chitti: Chitti = createChitti({
  home: config.home,
  hostName: config.hostName,
  toolsBaseUrl: `http://127.0.0.1:${config.port}`,
  publicUrl: config.publicUrl,
  harnesses,
  openHarness,
  manager: config.manager,
  voices: botsCodex ? createVoices(callVoices, report) : null,
  callKey: elevenLabsKey(elevenLabsSecret),
  cloudFiles: cloudFilesKey ? cloudAccess(cloudFilesKey, config.cloudFilesBucket) : null,
  sharedSkills: config.sharedSkills,
  accounts,
  enrolledDevices: () => devices?.list() ?? [],
  t3Db: config.t3Db,
  t3: config.t3,
  maps: config.seed === "lab" ? labMaps() : { key: keychainSecret(config.googleMapsItem, "Chitti Google Maps key") },
  sampleThreads: config.seed === "lab" ? labThreads() : undefined,
  logins: {
    source:
      config.seed === "lab"
        ? labVault()
        : onePassword(keychainSecret(config.onePasswordItem, "Chitti 1Password service account")),
    passkeys: passkeyStore(join(config.home, "passkeys.enc"), keychainKey()),
  },
  browse: config.harness === "real",
  kriyan: config.seed === "lab" ? null : { client: kriyanMcp(kriyanSignIn.token), auth: kriyanSignIn },
  watchGmail: config.seed !== "lab",
  mcpKey:
    process.platform === "darwin" && config.seed !== "lab"
      ? keychainKey(config.mcpItem, "Chitti MCP servers")
      : undefined,
  webhookOrigin: config.publicOrigin ?? undefined,
  webhookKey: config.publicOrigin ? keychainKey("chitti-routine-webhooks") : undefined,
  report,
});
if (config.seed === "lab") {
  if (Object.keys(chitti.log.state().bots).length === 0) {
    seedLab(chitti.log);
    seedUsage(chitti.log, chitti.ledger);
  }
  for (const [id, limits] of Object.entries(LAB_LIMITS()))
    if (harnesses[id]) (harnesses[id] as FakeHarness).limitsValue = limits;
}
const server = startHttp({
  ...config,
  chitti,
  whoIs: config.trustLocal ? trustLocal : tailscaleWhoIs(config.port),
  publicIngress: devices ? { devices, access: config.access ? cloudflareAccessWhoIs(config.access) : null } : null,
});
if (config.seed === "lab") report(`lab MCP servers: ${await connectLabMcp(chitti.mcp)}`);
const push = startPush(
  chitti.log,
  chitti.notices,
  fcmFromFile(join(config.secretsDir, "firebase-service-account.json")),
  report,
);
chitti.phone.onWake(push.wakePhone);
const sampleLimits = () => chitti.runner.refreshLimits().catch(() => {});
sampleLimits();
const sampler = setInterval(sampleLimits, 120_000);
const stopAccountWatch = accounts
  ? watchAccounts(
      chitti.log,
      accounts,
      () => crypto.randomUUID(),
      report,
      () => invalidateConnections(chitti.connectionServices),
    )
  : () => {};
const scheduler = createScheduler({ log: chitti.log });
const login = [
  config.trustLocal ? "trusts every program on this Mac as you" : "trusts Tailscale",
  config.publicOrigin ? `requires a device passkey at ${config.publicOrigin}` : null,
]
  .filter(Boolean)
  .join(", ");
console.log(
  `chitti listening on http://${server.hostname}:${server.port} (home ${config.home}, harnesses ${config.harness}, ${login}, push ${push.enabled ? "fcm" : "off: no firebase-service-account.json"})`,
);

let stopping = false;
const shutdown = async (restarting: boolean) => {
  if (stopping) return;
  stopping = true;
  scheduler.stop();
  stopAccountWatch();
  clearInterval(sampler);
  if (restarting) await chitti.park();
  await server.stop(true);
  devices?.close();
  await chitti.close();
  process.exit(0);
};
process.on("SIGTERM", () => shutdown(config.version !== "dev"));
process.on("SIGINT", () => shutdown(false));
