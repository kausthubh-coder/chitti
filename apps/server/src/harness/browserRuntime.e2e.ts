import { strict as assert } from "node:assert";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ScreenAccess } from "@chitti/core/protocol";
import { createChitti } from "../app.ts";
import { startHttp } from "../http/server.ts";
import { trustLocal } from "../http/whoIs.ts";
import { BROWSER_IDLE_MS } from "../screen/browsers.logic.ts";
import { browserLaunch, browserTool, type Reply } from "./browserTool.fixture.ts";
import { BrowserScripts } from "./claude/browserScripts.ts";
import { FakeHarness } from "./fakeHarness.ts";

const home = await realpath(await mkdtemp(join(tmpdir(), "chitti-browser-runtime-")));
const app = createChitti({
  home,
  toolsBaseUrl: "http://127.0.0.1:0",
  harnesses: { codex: new FakeHarness("codex", 60_000) },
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
assert(app.dispatch(crypto.randomUUID(), { type: "bot.create", id: "probe", job: "", apps: [] }).ok);
const launched = browserLaunch(app, home, server.port!);
const { endpoint, launch } = launched;
const { runtime, send, start, call } = browserTool(launched);

const site = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch(request) {
    const { pathname } = new URL(request.url);
    if (request.method === "POST")
      return new Response(null, { status: 303, headers: { location: `${pathname}/posted` } });
    if (pathname === "/statement.csv")
      return new Response("month,total", { headers: { "content-disposition": "attachment" } });
    return new Response(
      `<title>Page</title><a href="${pathname}/next">Next</a><form method="post"><input name="note"></form>
        <button onclick="if (confirm('Leave?')) location.href += '/agreed'">Agree</button>
        <a href="/statement.csv">Statement</a>`,
      { headers: { "content-type": "text/html" } },
    );
  },
});
const LINK = 'document.querySelector("a").click()';
const FORM = "document.forms[0].submit()";

async function waitFor(what: string, check: () => Promise<boolean>) {
  const deadline = Date.now() + 5000;
  while (!(await check())) {
    assert(Date.now() < deadline, `${what} never came`);
    await Bun.sleep(20);
  }
}
async function loads(path: string, action: string, end: string) {
  const chrome = await app.browsers.chromeFor("probe");
  const tab = (await chrome.pages()).find((page) => page.url.endsWith(path));
  assert(tab, `${path} is open`);
  const cdp = await chrome.connect(tab, AbortSignal.timeout(10_000));
  const startedAt = Date.now();
  await cdp.send("Runtime.evaluate", { expression: action, userGesture: true });
  await waitFor(end, async () => (await chrome.pages()).some((page) => page.url.endsWith(end)));
  cdp.close();
  return Date.now() - startedAt;
}

async function ok(name: string, input: object = {}) {
  const { text, failed } = await call(name, input);
  assert(!failed, `${name}: ${text}`);
  return text;
}
const act = (...actions: object[]) => ok("browser_act", { actions });
const refOf = (text: string, name: string) => {
  const ref = new RegExp(`(e\\d+) \\w+ "${name}"`).exec(text)?.[1];
  assert(ref, `${name} is in ${text}`);
  return ref;
};
const downloads = (access: ScreenAccess["downloads"]) =>
  assert(
    app.dispatch(crypto.randomUUID(), {
      type: "bot.update",
      botId: "probe",
      patch: { screenAccess: { browser: true, mac: true, downloads: access } },
    }).ok,
  );

try {
  await start();
  const { result } = await send("tools/list", {});
  assert.deepEqual(
    result?.tools?.map((tool) => (tool as { name: string }).name),
    ["open", "act", "snapshot", "read", "find", "run", "screenshot", "tabs"].map((name) => `browser_${name}`),
  );
  assert.match(await ok("browser_tabs"), /t1 .*about:blank/);
  console.log("ok the browser server Chitti starts for a bot opens that bot's Chrome and lists its tab");

  assert(app.dispatch(crypto.randomUUID(), { type: "chat.send", botId: "probe", text: "hold" }).ok);
  const chrome = await app.browsers.chromeFor("probe");
  await chrome.open(`${site.url}his`);
  await waitFor("his page", async () => (await chrome.pages()).some((page) => page.url.endsWith("/his")));
  const mine = await ok("browser_open", { url: `${site.url}mine` });
  assert.match(mine, /button "Agree"/);
  await loads("/his", LINK, "/his/next");
  await loads("/his/next", FORM, "/his/next/posted");
  await loads("/mine", LINK, "/mine/next");
  assert.match(await ok("browser_tabs"), /his\/next\/posted[\s\S]*current "Page" [^\n]*mine\/next/);
  console.log("ok pages open between the bot's calls, in its own tab and in his, and its next call sees them");

  const seen = await ok("browser_snapshot");
  const note = refOf(seen, "note");
  await act({ type: "fill", ref: note, text: "Rowan" });
  assert.match(await ok("browser_snapshot"), new RegExp(`${note} textbox "note" (focused )?= "Rowan"`));
  console.log("ok refs from one call still work in the next ones");

  const saved = await act({ type: "click", name: "Statement" });
  assert(saved.includes(`Downloaded "statement.csv" to ${join(home, "downloads", "statement.csv")}`), saved);
  assert.equal(await readFile(join(home, "downloads", "statement.csv"), "utf8"), "month,total");
  downloads("deny");
  assert.match(await act({ type: "click", name: "Statement" }), /was not allowed/);
  downloads("ask");
  const asking = act({ type: "click", name: "Statement" });
  const openApproval = () =>
    Object.values(app.log.state().cards).find(({ status, card }) => status === "open" && card.type === "approval");
  await waitFor("his download card", async () => !!openApproval());
  const card = openApproval()!;
  assert(card.card.type === "approval");
  assert.equal(card.card.title, `Let probe download from ${new URL(site.url).host} this turn?`);
  const answer = { type: "card.answer", botId: "probe", itemId: card.id, answer: { type: "approve" } } as const;
  assert(app.dispatch(crypto.randomUUID(), answer).ok);
  assert.match(await asking, /Downloaded "statement.csv" to .*statement \(2\)\.csv/);
  console.log("ok a download lands in the bot's folder, asks him when it should, and is refused when it must be");

  assert.match(await act({ type: "click", name: "Agree" }), /dialog confirm "Leave\?"/);
  const answered = await fetch(endpoint.url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${endpoint.token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "page_dialog", arguments: { answer: "accept" } },
    }),
  });
  assert.match(await answered.text(), /Accepted the confirm/);
  await waitFor("/agreed", async () => (await chrome.pages()).some((page) => page.url.endsWith("/next/agreed")));
  assert.match(await ok("browser_snapshot"), /next\/agreed[\s\S]*link "Next"/);
  console.log("ok a page moves on when page_dialog answers it between calls, and the bot can read it");

  const front = async () => URL.parse((await chrome.activePage(await chrome.pages()))?.url ?? "")?.pathname;
  await ok("browser_open", { url: `${site.url}front` });
  assert.equal(await front(), "/front");
  await ok("browser_run", { code: `use("t2"); return tabs()` });
  assert.equal(await front(), "/his/next/posted");
  await ok("browser_run", { code: `use("t3"); return tabs()` });
  assert.equal(await front(), "/mine/next/agreed");
  console.log("ok the live view follows the tab the bot works in");

  const cut = call("browser_act", {
    actions: [
      { type: "wait", text: "Never here" },
      { type: "click", name: "Next" },
    ],
  });
  await Bun.sleep(1500);
  const take = { type: "screen.take", botId: "probe", itemId: null, screen: "tab" } as const;
  assert(app.dispatch(crypto.randomUUID(), take).ok);
  await loads("/his/next/posted", LINK, "/posted/next");
  const { epoch } = app.log.state().leases["browser:probe"]!;
  const give = { type: "screen.give", botId: "probe", heldMs: 1000, cancel: false, epoch } as const;
  assert(app.dispatch(crypto.randomUUID(), give).ok);
  assert.match((await cut).text, /gave it back/);
  assert.match(await ok("browser_snapshot"), /mine\/next\/agreed/);
  console.log("ok when he takes the screen in the middle of a call the bot does nothing more, and keeps its tab after");

  const scripts = new BrowserScripts();
  const turn = async (name: string, input: object) => {
    const script = scripts.take("claude-session", launch)!;
    const heard = new Map<number, (reply: Reply) => void>();
    const transport: Parameters<typeof script.connect>[0] = {
      start: async () => {},
      send: async (message) => heard.get((message as Reply).id!)?.(message as Reply),
    };
    await script.connect(transport);
    const ask = (id: number, method: string, params: Record<string, unknown>) =>
      new Promise<Reply>((resolve) => {
        heard.set(id, resolve);
        transport.onmessage?.({ id, method, params });
      });
    await ask(0, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "chitti-e2e", version: "1" },
    });
    transport.onmessage?.({ method: "notifications/initialized" });
    const { result } = await ask(1, "tools/call", { name, arguments: input });
    scripts.keep("claude-session", script);
    return result?.content?.map((part) => part.text).join("\n") ?? "";
  };
  const kept = refOf(await turn("browser_open", { url: `${site.url}kept` }), "note");
  const later = await turn("browser_act", { actions: [{ type: "fill", ref: kept, text: "Later" }] });
  assert.match(later, /textbox "note" (focused )?= "Later"/);
  console.log("ok a Claude turn's tab and refs still work in its next turn");

  assert(app.dispatch(crypto.randomUUID(), { type: "turn.stop", botId: "probe" }).ok);
  await waitFor("the bot to stop", async () => !app.runner.isRunning("probe"));
  await app.browsers.sweep(Date.now() + BROWSER_IDLE_MS + 1000);
  assert.equal((await chrome.pages()).length, 0);
  assert.match((await call("browser_snapshot")).text, /You have no tab open yet|No open tab/);
  assert.match(await ok("browser_open", { url: `${site.url}again` }), /button "Agree"/);
  scripts.close();
  console.log("ok after Chrome closes for being idle, the bot's next call opens it again");
} finally {
  runtime.kill();
  site.stop(true);
  await server.stop(true);
  await app.close();
  await rm(home, { recursive: true, force: true });
}
process.exit(0);
