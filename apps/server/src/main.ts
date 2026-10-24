import { createChitti } from "./app.ts";
import { loadConfig } from "./config.ts";
import { ClaudeHarness } from "./harness/claude/claudeHarness.ts";
import { CodexHarness } from "./harness/codex/codexHarness.ts";
import { FakeHarness } from "./harness/fakeHarness.ts";
import { startHttp } from "./http/server.ts";
import { seedLab } from "./seed/lab.ts";

const config = loadConfig();
const report = (line: string) => line && console.error(`[chitti] ${line}`);
const harnesses =
  config.harness === "fake"
    ? { codex: new FakeHarness("codex", 400), claude: new FakeHarness("claude", 400) }
    : { codex: new CodexHarness(report), claude: new ClaudeHarness(report) };
const chitti = createChitti({ home: config.home, toolsBaseUrl: `http://127.0.0.1:${config.port}`, harnesses, report });
if (config.seed === "lab" && Object.keys(chitti.log.state().bots).length === 0) seedLab(chitti.log);
const server = startHttp({ ...config, chitti });
console.log(
  `chitti listening on http://${server.hostname}:${server.port} (home ${config.home}, harnesses ${config.harness})`,
);

const shutdown = async () => {
  server.stop();
  await chitti.close();
  process.exit(0);
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
