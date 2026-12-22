import { strict as assert } from "node:assert";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createChitti } from "../app.ts";
import { startHttp } from "../http/server.ts";
import { trustLocal } from "../http/whoIs.ts";
import { browserUseFolder } from "../screen/browserUse.ts";
import { browserServer, withScreenLease } from "./browserUse.logic.ts";
import { prepareCodexHome } from "./codex/codexHome.ts";
import { FakeHarness } from "./fakeHarness.ts";

const ROUNDS = 6;
const BOT = "probe";
const HELPERS = ["ada", "mira", "rowan"];
const home = await mkdtemp(join(tmpdir(), "chitti-shared-browser-"));
const codexHome = prepareCodexHome(join(home, "codex"));
assert(codexHome.cuaRepl, "ChatGPT's computer use plugin is installed on this Mac");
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

const pinned = browserServer(codexHome.cuaRepl, join(browserUseFolder(home), `${BOT}.sock`));
assert(pinned);

type Reply = { id?: number; method?: string; result?: { content?: { text?: string }[]; isError?: boolean } };
const errors: string[] = [];

function agent(name: string) {
  const endpoint =
    name === "manager" ? app.gateway.endpoint(BOT, "manager") : app.gateway.endpoint(BOT, "worker", name);
  const { command, args, env } = withScreenLease(
    pinned!,
    { ...endpoint, url: `http://127.0.0.1:${server.port}/mcp` },
    "browser",
  );
  const runtime = Bun.spawn([command, ...args], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "inherit",
    env: { ...process.env, ...env },
  });
  const replies = new Map<number, (reply: Reply) => void>();
  void (async () => {
    let buffer = "";
    const decoder = new TextDecoder();
    for await (const chunk of runtime.stdout) {
      buffer += decoder.decode(chunk, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop()!;
      for (const line of lines) {
        const reply = JSON.parse(line) as Reply;
        if (reply.id && !reply.method) replies.get(reply.id)?.(reply);
      }
    }
  })();
  let id = 0;
  const write = (message: object) => {
    runtime.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
    runtime.stdin.flush();
  };
  const send = (method: string, params: object) => {
    const mine = ++id;
    write({ id: mine, method, params });
    return Promise.race([
      new Promise<Reply>((resolve) => replies.set(mine, resolve)),
      Bun.sleep(60_000).then((): Reply => ({ result: { isError: true, content: [{ text: "no answer in 60 s" }] } })),
    ]);
  };
  return {
    name,
    runtime,
    async start() {
      await send("initialize", {
        protocolVersion: "2025-06-18",
        capabilities: { elicitation: {} },
        clientInfo: { name, version: "1" },
      });
      write({ method: "notifications/initialized" });
    },
    async js(code: string) {
      const { result } = await send("tools/call", { name: "js", arguments: { code } });
      const text = result?.content?.map((part) => part.text).join("\n") ?? "";
      if (result?.isError) errors.push(`${name}: ${text.slice(0, 200)}`);
      return text;
    },
  };
}

const agents = ["manager", ...HELPERS].map(agent);
const [manager, , mira, rowan] = agents;
try {
  for (const worker of HELPERS)
    app.log.append({ type: "work.started", botId: BOT, workId: worker, worker, task: `Fill the form for ${worker}` });
  await Promise.all(
    agents.map(async ({ name, start, js }) => {
      await start();
      await js(`var mine = await cua.createBrowserTab("1", "${site.url}${name}");`);
      for (let round = 0; round < ROUNDS; round++) {
        await js(`await mine.playwright.locator("[name=f${round}]").fill("${name} ${round}");`);
        if (round % 2 && name !== "manager") {
          await js(
            `var other = await cua.createBrowserTab("1", "${site.url}${name}/extra${round}"); await other.close();`,
          );
        }
        await Bun.sleep(200);
      }
    }),
  );
  const formOf = (tab: string) =>
    `await ${tab}.playwright.evaluate(() => [...document.querySelectorAll("input")].map((input) => input.value).join())`;
  const chrome = await app.browsers.chromeFor(BOT);
  const paths = async () => (await chrome.pages()).map((page) => new URL(page.url).pathname).sort();
  const open = await paths();
  const forms = await Promise.all(agents.map(({ js }) => js(`nodeRepl.write(${formOf("mine")})`)));
  assert.deepEqual(errors, []);
  const filled = (name: string) => Array.from({ length: ROUNDS }, (_, n) => `${name} ${n}`).join();
  for (const [at, { name }] of agents.entries()) {
    assert(forms[at]!.includes(filled(name)), `${name}'s form kept its text`);
    assert(open.includes(`/${name}`), `${name}'s tab is open`);
  }
  console.log("ok a manager and three helpers fill their own forms at once, with no lost turn, tab or text");

  const read = (path: string) => `var tabs = await cua.listTabs({ browser: "1", emit: false });
    var found = await cua.getTab(tabs.find((tab) => tab.url.endsWith("${path}")).id, { browser: "1" });
    nodeRepl.write(${formOf("found")});`;
  const refused = await manager!.js(read("/ada"));
  assert.match(errors.splice(0).join(), /already part of browser session/, refused);
  assert((await paths()).includes("/ada"));
  console.log("ok the manager can't take a tab from a helper that is still working");

  app.log.append({ type: "work.ended", botId: BOT, workId: "ada", status: "completed", report: "Filled" });
  await Bun.sleep(1500);
  const taken = await manager!.js(read("/ada"));
  assert.deepEqual(errors, []);
  assert(taken.includes(filled("ada")), taken);
  console.log("ok the manager picks up a finished helper's tab with its text, while the others keep working");

  const cut = mira!.js(`await mine.title(); await new Promise((resolve) => setTimeout(resolve, 40_000));`);
  await Bun.sleep(1500);
  assert(app.dispatch(crypto.randomUUID(), { type: "screen.take", botId: BOT, itemId: null, screen: "tab" }).ok);
  await Bun.sleep(1500);
  const { epoch } = app.log.state().leases[`browser:${BOT}`]!;
  assert(app.dispatch(crypto.randomUUID(), { type: "screen.give", botId: BOT, heldMs: 1500, cancel: false, epoch }).ok);
  assert.match(await cut, /gave it back/);
  for (const { name, js } of [manager!, rowan!, mira!]) {
    if (name !== "mira") assert.match(await js("await mine.title();"), /gave it back/);
    const text = await js(read(`/${name}`));
    assert(text.includes(filled(name)), `${name} after Take over: ${text}`);
  }
  assert.deepEqual(errors, []);
  console.log("ok after he takes over and gives it back, everyone still has their own form");

  rowan!.runtime.kill();
  await rowan!.runtime.exited;
  const again = agent("rowan");
  agents.push(again);
  await again.start();
  assert((await again.js(read("/rowan"))).includes(filled("rowan")));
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
