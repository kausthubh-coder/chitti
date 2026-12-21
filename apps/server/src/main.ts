import { homedir } from "node:os";
import { join } from "node:path";
import { createChitti } from "./app.ts";
import { loadConfig } from "./config.ts";
import { composioFromSecrets } from "./connections/composio.ts";
import { watchAccounts } from "./connections/health.ts";
import { labComposio } from "./connections/labComposio.ts";
import { invalidateConnections } from "./connections/view.ts";
import { openDeviceStore } from "./devices/deviceStore.ts";
import { askClaude, ClaudeHarness } from "./harness/claude/claudeHarness.ts";
import { scriptReadDenials } from "./harness/claude/scriptSandbox.logic.ts";
import { CodexHarness } from "./harness/codex/codexHarness.ts";
import { prepareCodexHome } from "./harness/codex/codexHome.ts";
import { fakeAsk } from "./harness/fakeAsk.logic.ts";
import { FakeHarness } from "./harness/fakeHarness.ts";
import { startHttp } from "./http/server.ts";
import { cloudflareAccessWhoIs, tailscaleWhoIs, trustLocal } from "./http/whoIs.ts";
import { keychainKey, passkeyStore } from "./logins/passkeys.ts";
import { onePassword } from "./logins/vault.ts";
import { kriyanAuth, kriyanMcp } from "./planner/kriyan.ts";
import { fcmFromFile } from "./push/fcm.ts";
import { startPush } from "./push/push.ts";
import { createScheduler } from "./scheduler/scheduler.ts";
import { LAB_LIMITS, seedLab, seedUsage } from "./seed/lab.ts";

const config = loadConfig();
const report = (line: string) => line && console.error(`[chitti] ${line}`);
const codexHome = config.harness === "fake" ? null : prepareCodexHome(join(config.home, "codex"));
if (codexHome && !codexHome.computerUse)
  report("bots' Codex has no computer use: ChatGPT's unified-computer-use plugin isn't in ~/.codex/plugins/cache");
const codex = codexHome ? new CodexHarness(report, undefined, codexHome) : null;
const harnesses =
  codex && codexHome
    ? {
        codex,
        claude: new ClaudeHarness(
          report,
          codexHome.cuaRepl,
          config.claudeProfiles,
          scriptReadDenials({
            chittiHome: config.home,
            secretsDir: config.secretsDir,
            userHome: homedir(),
            claudeProfiles: config.claudeProfiles,
          }),
        ),
      }
    : { codex: new FakeHarness("codex", 400), claude: new FakeHarness("claude", 400) };
const kriyanSignIn = kriyanAuth({ file: join(config.home, "kriyan-oauth.json") });
const devices = config.publicOrigin
  ? openDeviceStore(join(config.home, "device-auth.sqlite"), new URL(config.publicOrigin).hostname)
  : null;
const accounts = config.seed === "lab" ? labComposio() : composioFromSecrets(config.secretsDir);
const chitti = createChitti({
  home: config.home,
  hostName: config.hostName,
  toolsBaseUrl: `http://127.0.0.1:${config.port}`,
  publicUrl: config.publicUrl,
  harnesses,
  manager: config.manager,
  voice: codex?.voice() ?? null,
  sharedSkills: config.sharedSkills,
  accounts,
  enrolledDevices: () => devices?.list() ?? [],
  t3Db: config.t3Db,
  t3: config.t3,
  logins: {
    source: onePassword(),
    passkeys: passkeyStore(join(config.home, "passkeys.enc"), keychainKey()),
  },
  browse: config.harness === "real",
  kriyan: config.seed === "lab" ? null : { client: kriyanMcp(kriyanSignIn.token), auth: kriyanSignIn },
  ask: config.harness === "fake" ? fakeAsk : (prompt) => askClaude(prompt, config.home),
  watchGmail: config.seed !== "lab",
  webhookOrigin: config.publicOrigin ?? undefined,
  webhookKey: config.publicOrigin ? keychainKey("chitti-routine-webhooks") : undefined,
  report,
});
if (config.seed === "lab") {
  if (Object.keys(chitti.log.state().bots).length === 0) {
    seedLab(chitti.log);
    seedUsage(chitti.log, chitti.ledger);
  }
  const limits = LAB_LIMITS();
  (harnesses.codex as FakeHarness).limitsValue = limits.codex;
  (harnesses.claude as FakeHarness).limitsValue = limits.claude;
}
const server = startHttp({
  ...config,
  chitti,
  whoIs: config.trustLocal ? trustLocal : tailscaleWhoIs(config.port),
  publicIngress: devices ? { devices, access: config.access ? cloudflareAccessWhoIs(config.access) : null } : null,
});
const push = startPush(
  chitti.log,
  fcmFromFile(join(config.secretsDir, "firebase-service-account.json")),
  report,
  chitti.presence,
);
chitti.phone.onWake(push.wakePhone);
const sampleLimits = () => chitti.runner.refreshLimits().catch(() => {});
sampleLimits();
const sampler = setInterval(sampleLimits, 120_000);
const t3Poller = setInterval(() => void chitti.t3?.poll(Date.now()), 5_000);
const stopAccountWatch = accounts
  ? watchAccounts(
      chitti.log,
      accounts,
      () => crypto.randomUUID(),
      report,
      () => invalidateConnections(chitti.connectionServices),
    )
  : () => {};
const scheduler = createScheduler({
  log: chitti.log,
  home: config.home,
  tidy: chitti.tidy,
  takeNotes: chitti.takeNotes,
  report,
});
const login = [
  config.trustLocal ? "trusts every program on this Mac as you" : "trusts Tailscale",
  config.publicOrigin ? `requires a device passkey at ${config.publicOrigin}` : null,
]
  .filter(Boolean)
  .join(", ");
console.log(
  `chitti listening on http://${server.hostname}:${server.port} (home ${config.home}, harnesses ${config.harness}, ${login}, push ${push.enabled ? "fcm" : "off: no firebase-service-account.json"})`,
);

const shutdown = async (restarting: boolean) => {
  scheduler.stop();
  stopAccountWatch();
  clearInterval(sampler);
  clearInterval(t3Poller);
  await server.stop(true);
  devices?.close();
  await chitti.close({ restarting });
  process.exit(0);
};
process.on("SIGTERM", () => shutdown(config.version !== "dev"));
process.on("SIGINT", () => shutdown(false));
