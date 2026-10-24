import { join } from "node:path";
import { createChitti } from "./app.ts";
import { loadConfig } from "./config.ts";
import { executorFromSecrets } from "./connections/executor.ts";
import { askClaude, ClaudeHarness } from "./harness/claude/claudeHarness.ts";
import { CodexHarness } from "./harness/codex/codexHarness.ts";
import { FakeHarness } from "./harness/fakeHarness.ts";
import { startHttp } from "./http/server.ts";
import { chittiChrome } from "./logins/chittiChrome.ts";
import { onePassword, vaultSecret } from "./logins/onepassword.ts";
import { keychainKey, passkeyStore } from "./logins/passkeys.ts";
import { kriyanClient } from "./planner/kriyan.ts";
import { fcmFromFile } from "./push/fcm.ts";
import { startPush } from "./push/push.ts";
import { createScheduler } from "./scheduler/scheduler.ts";
import { LAB_LIMITS, seedLab, seedUsage } from "./seed/lab.ts";

const config = loadConfig();
const report = (line: string) => line && console.error(`[chitti] ${line}`);
const harnesses =
  config.harness === "fake"
    ? { codex: new FakeHarness("codex", 400), claude: new FakeHarness("claude", 400) }
    : { codex: new CodexHarness(report), claude: new ClaudeHarness(report) };
let kriyanToken: { value: string; at: number } | null = null;
const kriyan = kriyanClient(async () => {
  if (kriyanToken && Date.now() - kriyanToken.at < 10 * 60_000) return kriyanToken.value;
  const value = await vaultSecret("kriyan");
  kriyanToken = value ? { value, at: Date.now() } : null;
  return value;
});
const chitti = createChitti({
  home: config.home,
  toolsBaseUrl: `http://127.0.0.1:${config.port}`,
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
  kriyan: config.seed === "lab" ? null : kriyan,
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
