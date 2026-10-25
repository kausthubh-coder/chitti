import { join } from "node:path";
import { createChitti } from "./app.ts";
import { loadConfig } from "./config.ts";
import { executorFromSecrets } from "./connections/executor.ts";
import { askClaude, ClaudeHarness } from "./harness/claude/claudeHarness.ts";
import { CodexHarness } from "./harness/codex/codexHarness.ts";
import { prepareCodexHome } from "./harness/codex/codexHome.ts";
import { FakeHarness } from "./harness/fakeHarness.ts";
import { startHttp } from "./http/server.ts";
import { chittiChrome } from "./logins/chittiChrome.ts";
import { onePassword } from "./logins/onepassword.ts";
import { keychainKey, passkeyStore } from "./logins/passkeys.ts";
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
const harnesses = codexHome
  ? { codex: new CodexHarness(report, undefined, codexHome), claude: new ClaudeHarness(report) }
  : { codex: new FakeHarness("codex", 400), claude: new FakeHarness("claude", 400) };
const kriyanSignIn = kriyanAuth({ file: join(config.home, "kriyan-oauth.json") });
const chitti = createChitti({
  home: config.home,
  toolsBaseUrl: `http://127.0.0.1:${config.port}`,
  publicUrl: config.publicUrl,
  harnesses,
  sharedSkills: config.sharedSkills,
  executor: executorFromSecrets(config.secretsDir),
  t3Db: config.t3Db,
  logins: {
    chrome: chittiChrome({ port: config.chromePort, profileDir: join(config.home, "chrome") }),
    source: onePassword(),
    passkeys: passkeyStore(join(config.home, "passkeys.enc"), keychainKey()),
  },
  browse: config.harness === "real",
  kriyan: config.seed === "lab" ? null : { client: kriyanMcp(kriyanSignIn.token), auth: kriyanSignIn },
  ask: config.harness === "fake" ? undefined : (prompt) => askClaude(prompt, config.home),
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
const server = startHttp({ ...config, chitti });
const push = startPush(chitti.log, fcmFromFile(join(config.secretsDir, "firebase-service-account.json")), report);
const sampleLimits = () => chitti.runner.refreshLimits().catch(() => {});
sampleLimits();
const sampler = setInterval(sampleLimits, 120_000);
const scheduler = createScheduler({ log: chitti.log, home: config.home, tidy: chitti.tidy, report });
console.log(
  `chitti listening on http://${server.hostname}:${server.port} (home ${config.home}, harnesses ${config.harness}, push ${push.enabled ? "fcm" : "off: no firebase-service-account.json"})`,
);

const shutdown = async () => {
  scheduler.stop();
  clearInterval(sampler);
  server.stop();
  await chitti.close();
  process.exit(0);
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
