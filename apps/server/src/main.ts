import { join } from "node:path";
import { createChitti } from "./app.ts";
import { loadConfig } from "./config.ts";
import { executorFromSecrets } from "./connections/executor.ts";
import { askClaude, ClaudeHarness } from "./harness/claude/claudeHarness.ts";
import { CodexHarness } from "./harness/codex/codexHarness.ts";
import { FakeHarness } from "./harness/fakeHarness.ts";
import { startHttp } from "./http/server.ts";
import { chittiChrome } from "./logins/chittiChrome.ts";
import { onePassword } from "./logins/onepassword.ts";
import { keychainKey, passkeyStore } from "./logins/passkeys.ts";
import { createScheduler } from "./scheduler/scheduler.ts";
import { seedLab } from "./seed/lab.ts";

const config = loadConfig();
const report = (line: string) => line && console.error(`[chitti] ${line}`);
const harnesses =
  config.harness === "fake"
    ? { codex: new FakeHarness("codex", 400), claude: new FakeHarness("claude", 400) }
    : { codex: new CodexHarness(report), claude: new ClaudeHarness(report) };
const chitti = createChitti({
  home: config.home,
  toolsBaseUrl: `http://127.0.0.1:${config.port}`,
  harnesses,
  sharedSkills: config.sharedSkills,
  executor: executorFromSecrets(config.secretsDir),
  logins: {
    chrome: chittiChrome({ port: config.chromePort, profileDir: join(config.home, "chrome") }),
    source: onePassword(),
    passkeys: passkeyStore(join(config.home, "passkeys.enc"), keychainKey()),
  },
  ask: config.harness === "fake" ? undefined : (prompt) => askClaude(prompt, config.home),
  report,
});
if (config.seed === "lab" && Object.keys(chitti.log.state().bots).length === 0) seedLab(chitti.log);
const server = startHttp({ ...config, chitti });
const scheduler = createScheduler({ log: chitti.log, home: config.home, tidy: chitti.tidy, report });
console.log(
  `chitti listening on http://${server.hostname}:${server.port} (home ${config.home}, harnesses ${config.harness})`,
);

const shutdown = async () => {
  scheduler.stop();
  server.stop();
  await chitti.close();
  process.exit(0);
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
