import { strict as assert } from "node:assert";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createChitti } from "../app.ts";
import { startHttp } from "../http/server.ts";
import { trustLocal } from "../http/whoIs.ts";
import { browserLaunch, browserTool } from "./browserTool.fixture.ts";
import { FakeHarness } from "./fakeHarness.ts";

const ROUNDS = 6;
const BOT = "probe";
const HELPERS = ["ada", "mira", "rowan"];
const home = await mkdtemp(join(tmpdir(), "chitti-shared-browser-"));
const app = createChitti({
  home,
  toolsBaseUrl: "http://127.0.0.1:0",
  harnesses: { codex: new FakeHarness("codex", 600_000) },
  browse: true,
  headlessChrome: true,
  report: (line) => console.error(line),
});
const server = startHttp({
  port: 0,
  host: "127.0.0.1",
  webDist: join(home, "none"),
  version: "test",
  chitti: app,
  whoIs: trustLocal,
});
const site = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch(request) {
    const { pathname } = new URL(request.url);
    const fields = Array.from({ length: ROUNDS }, (_, n) => `<label>Field ${n}<input name="f${n}"></label>`).join("");
    return new Response(`<title>${pathname}</title><form>${fields}</form>`, {
      headers: { "content-type": "text/html" },
    });
  },
});
assert(app.dispatch(crypto.randomUUID(), { type: "bot.create", id: BOT, job: "", apps: [] }).ok);
assert(app.dispatch(crypto.randomUUID(), { type: "chat.send", botId: BOT, text: "hold" }).ok);

const errors: string[] = [];
function agent(name: string) {
  const tool = browserTool(browserLaunch(app, home, server.port!, name === "manager" ? undefined : name));
  return {
    name,
    ...tool,
    async use(tool_: string, input: object = {}) {
      const { text, failed } = await tool.call(tool_, input);
      if (failed) errors.push(`${name}: ${text.slice(0, 200)}`);
      return text;
    },
  };
}
const keeps = (text: string, name: string) =>
  Array.from({ length: ROUNDS }, (_, n) => `textbox "Field ${n}" = "${name} ${n}"`).every((field) =>
    text.replaceAll(" focused", "").includes(field),
  );

const agents = ["manager", ...HELPERS].map(agent);
const [manager, , mira, rowan] = agents;
try {
  for (const worker of HELPERS)
    app.log.append({ type: "work.started", botId: BOT, workId: worker, worker, task: `Fill the form for ${worker}` });
  await Promise.all(
    agents.map(async ({ name, start, use }) => {
      await start();
      await use("browser_open", { url: `${site.url}${name}` });
      for (let round = 0; round < ROUNDS; round++) {
        await use("browser_act", { actions: [{ type: "fill", name: `Field ${round}`, text: `${name} ${round}` }] });
        if (round % 2 && name !== "manager") {
          const extra = /^(t\d+) /.exec(await use("browser_open", { url: `${site.url}${name}/extra${round}` }))?.[1];
          assert(extra, `${name} opened an extra tab`);
          await use("browser_tabs", { close: true, tabId: extra });
          await use("browser_run", {
            code: `use(tabs().split("\\n").find((tab) => tab.endsWith("/${name}")).split(" ")[0])`,
          });
        }
        await Bun.sleep(200);
      }
    }),
  );
  const forms = await Promise.all(agents.map(({ use }) => use("browser_snapshot")));
  assert.deepEqual(errors, []);
  const chrome = await app.browsers.chromeFor(BOT);
  const open = (await chrome.pages()).map((page) => URL.parse(page.url)?.pathname).filter((path) => path !== "blank");
  assert.deepEqual(open.sort(), ["/ada", "/manager", "/mira", "/rowan"]);
  for (const [at, { name }] of agents.entries()) assert(keeps(forms[at]!, name), `${name}'s form: ${forms[at]}`);
  console.log("ok a manager and three helpers fill their own forms at once, with no lost turn, tab or text");

  const read = (path: string) => ({
    code: `use(tabs().split("\\n").find((tab) => tab.endsWith("${path}")).split(" ")[0]); return snapshot()`,
  });
  app.log.append({ type: "work.ended", botId: BOT, workId: "ada", status: "completed", report: "Filled" });
  const taken = await manager!.use("browser_run", read("/ada"));
  assert.deepEqual(errors, []);
  assert(keeps(taken, "ada"), taken);
  console.log("ok the manager picks up a finished helper's tab with its text, while the others keep working");

  const cut = mira!.use("browser_act", { actions: [{ type: "wait", text: "Never here" }] });
  await Bun.sleep(1500);
  assert(app.dispatch(crypto.randomUUID(), { type: "screen.take", botId: BOT, itemId: null, screen: "tab" }).ok);
  await Bun.sleep(1500);
  const { epoch } = app.log.state().leases[`browser:${BOT}`]!;
  assert(app.dispatch(crypto.randomUUID(), { type: "screen.give", botId: BOT, heldMs: 1500, cancel: false, epoch }).ok);
  assert.match(await cut, /gave it back/);
  for (const { name, use } of [manager!, rowan!, mira!]) {
    if (name !== "mira") assert.match(await use("browser_snapshot"), /gave it back/);
    const text = await use("browser_run", read(`/${name}`));
    assert(keeps(text, name), `${name} after Take over: ${text}`);
  }
  assert.deepEqual(errors, []);
  console.log("ok after he takes over and gives it back, everyone still has their own form");

  rowan!.runtime.kill();
  await rowan!.runtime.exited;
  const again = agent("rowan");
  agents.push(again);
  await again.start();
  assert(keeps(await again.use("browser_run", read("/rowan")), "rowan"));
  assert.deepEqual(errors, []);
  console.log("ok a helper whose browser script stopped finds its tab and text again");
} finally {
  for (const { runtime } of agents) runtime.kill();
  await Promise.all(agents.map(({ runtime }) => runtime.exited));
  site.stop(true);
  await server.stop(true);
  await app.close();
  await rm(home, { recursive: true, force: true });
}
process.exit(0);
