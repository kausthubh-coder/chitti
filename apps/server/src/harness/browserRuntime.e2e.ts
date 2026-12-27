import { strict as assert } from "node:assert";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createChitti } from "../app.ts";
import { startHttp } from "../http/server.ts";
import { trustLocal } from "../http/whoIs.ts";
import { browserUseFolder } from "../screen/browserUse.ts";
import { browserServer, withScreenLease } from "./browserUse.logic.ts";
import { BrowserScripts } from "./claude/browserScripts.ts";
import { prepareCodexHome } from "./codex/codexHome.ts";
import { FakeHarness } from "./fakeHarness.ts";

const home = await mkdtemp(join(tmpdir(), "chitti-browser-runtime-"));
const codexHome = prepareCodexHome(join(home, "codex"));
assert(codexHome.cuaRepl, "ChatGPT's computer use plugin is installed on this Mac");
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

const endpoint = { ...app.gateway.endpoint("probe", "worker"), url: `http://127.0.0.1:${server.port}/mcp` };
const pinned = browserServer(codexHome.cuaRepl, join(browserUseFolder(home), "probe.sock"));
assert(pinned);
const { command, args, env } = withScreenLease(pinned, endpoint, "browser");
const runtime = Bun.spawn([command, ...args], {
  stdin: "pipe",
  stdout: "pipe",
  stderr: "inherit",
  env: { ...process.env, ...env },
});
type Reply = { id?: number; method?: string; result?: { content?: { text?: string }[]; isError?: boolean } };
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
function send(method: string, params: object) {
  const mine = ++id;
  runtime.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: mine, method, params })}\n`);
  runtime.stdin.flush();
  return Promise.race([
    new Promise<Reply>((resolve) => replies.set(mine, resolve)),
    Bun.sleep(60_000).then(() => {
      throw new Error(`${method} did not answer`);
    }),
  ]);
}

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
        <a href="/statement.csv" download>Statement</a><label>Paper<input type="file"></label>`,
      { headers: { "content-type": "text/html" } },
    );
  },
});
const LINK = 'document.querySelector("a").click()';
const FORM = "document.forms[0].submit()";
const REDIRECT = 'setTimeout(() => (location.href += "/redirected"), 300)';
const POPUP = 'void window.open(location.href + "/popup")';

async function chitti(name: string, args: object) {
  const response = await fetch(endpoint.url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${endpoint.token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const { result } = (await response.json()) as Reply;
  return result?.content?.map((part) => part.text).join("\n") ?? "";
}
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

try {
  await send("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: { elicitation: {} },
    clientInfo: { name: "chitti-e2e", version: "1" },
  });
  runtime.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
  const js = async (code: string) => {
    const { result } = await send("tools/call", { name: "js", arguments: { code } });
    const text = result?.content?.map((part) => part.text).join("\n") ?? "";
    assert(!result?.isError, text);
    return text;
  };
  assert.match(await js('nodeRepl.write("browsers: " + (await cua.listBrowsers()).length)'), /browsers: 1/);
  console.log("ok the runtime Chitti starts for a bot lists that bot's Chrome");

  assert(app.dispatch(crypto.randomUUID(), { type: "chat.send", botId: "probe", text: "hold" }).ok);
  const chrome = await app.browsers.chromeFor("probe");
  for (const page of ["alone", "his"]) await chrome.open(`${site.url}${page}`);
  await waitFor("his page", async () => (await chrome.pages()).some((page) => page.url.endsWith("/his")));
  const untouched = [await loads("/alone", LINK, "/alone/next"), await loads("/alone/next", FORM, "/next/posted")];
  await js(`var mine = await cua.createBrowserTab("1"); await mine.goto("${site.url}mine");
    var tabs = await cua.listTabs({ browser: "1", emit: false });
    var his = await cua.getTab(tabs.find((tab) => tab.url.endsWith("/his")).id, { browser: "1" });`);
  const opened = [
    await loads("/his", LINK, "/his/next"),
    await loads("/his/next", FORM, "/his/next/posted"),
    await loads("/mine", LINK, "/mine/next"),
    await loads("/mine/next", REDIRECT, "/mine/next/redirected"),
    await loads("/mine/next/redirected", POPUP, "/redirected/popup"),
  ];
  assert(Math.max(...opened) < Math.max(...untouched) + 2000, `${opened} ms against ${untouched} ms`);
  assert.match(
    await js('nodeRepl.write((await his.url()) + " " + (await mine.url()))'),
    /his\/next\/posted .*mine\/next\/redirected/,
  );
  console.log(
    `ok pages open between the bot's calls in ${opened.join(", ")} ms (${untouched.join(", ")} ms in a tab the bot never used), and its next call sees them`,
  );

  const button = /(\d+) button Agree/.exec(await js("await mine.getAXState({ disableDiffing: true });"))?.[1];
  await Bun.sleep(1000);
  await js(`await mine.setValue(${button} - 1, "Rowan"); nodeRepl.write("typed")`);
  await js(`await mine.click(${button} - 1)`);
  assert.match(
    await js('nodeRepl.write(await mine.playwright.evaluate(() => document.querySelector("[name=note]").value))'),
    /Rowan/,
  );
  console.log("ok element numbers from one call still work in the next ones");

  const saved = await js(`var download = mine.playwright.waitForEvent("download", { timeoutMs: 8000 });
    await mine.playwright.getByRole("link", { name: "Statement" }).click({});
    await download;
    nodeRepl.write("saved");`);
  assert.match(saved, /saved/);
  console.log("ok a call can start by waiting for a download");

  const refused = await send("tools/call", {
    name: "js",
    arguments: {
      code: `var opening = mine.playwright.waitForEvent("filechooser", { timeoutMs: 8000 });
        await mine.playwright.locator("input[type=file]").click({});
        await (await opening).setFiles(["/etc/hosts"]);`,
    },
  });
  const held = `nodeRepl.write(await mine.playwright.evaluate(() => [...document.querySelector("[type=file]").files].map((file) => file.name).join() || "nothing"))`;
  assert.match(refused.result?.content?.map((part) => part.text).join("\n") ?? "", /Call Chitti's attach_file/);
  assert.match(await js(held), /nothing/);
  await Bun.write(join(home, "bots", "probe", "files", "resume.pdf"), "resume");
  const page = `${site.url}mine/next/redirected`;
  const listed = await chitti("attach_file", { site: page });
  const field = /(\S+) "Paper"/.exec(listed)?.[1];
  assert(field, listed);
  assert.match(await chitti("attach_file", { site: page, files: ["files/resume.pdf"], field }), /Attached resume\.pdf/);
  assert.match(await js(held), /resume\.pdf/);
  console.log(
    "ok the runtime can't choose a file and names attach_file, which attaches it, and the bot sees it on the page",
  );

  const agree = `await mine.playwright.getByRole("button", { name: "Agree" }).click({})`;
  await send("tools/call", { name: "js", arguments: { code: agree } });
  assert.match(await chitti("page_dialog", { answer: "accept" }), /Accepted the confirm/);
  await waitFor("/agreed", async () => (await chrome.pages()).some((page) => page.url.endsWith("/redirected/agreed")));
  assert.match(await js('nodeRepl.write(await mine.playwright.locator("a").first().innerText({}))'), /Next/);
  console.log("ok a page moves on when its dialog is answered between calls, and the bot can read it");

  await send("tools/call", { name: "js_reset", arguments: {} });
  await loads("/his/next/posted", LINK, "/his/next/posted/next");
  assert.match(await js('nodeRepl.write("hello")'), /getAXState/);
  console.log("ok a reset lets go of the tabs too, and the next call still explains the API");

  const cut = send("tools/call", {
    name: "js",
    arguments: {
      code: `var tabs = await cua.listTabs({ browser: "1", emit: false });
        for (const tab of tabs) if (tab.url.includes("/his")) await cua.getTab(tab.id, { browser: "1" });
        await new Promise((resolve) => setTimeout(resolve, 40_000));`,
    },
  });
  await Bun.sleep(3000);
  const take = { type: "screen.take", botId: "probe", itemId: null, screen: "tab" } as const;
  assert(app.dispatch(crypto.randomUUID(), take).ok);
  await loads("/his/next/posted/next", LINK, "/posted/next/next");
  const { epoch } = app.log.state().leases["browser:probe"]!;
  assert(
    app.dispatch(crypto.randomUUID(), { type: "screen.give", botId: "probe", heldMs: 1000, cancel: false, epoch }).ok,
  );
  assert.match((await cut).result?.content?.[0]?.text ?? "", /gave it back/);
  assert.match(await js(`nodeRepl.write(JSON.stringify(await cua.listTabs({ browser: "1", emit: false })))`), /mine/);
  console.log("ok links open while he has the screen after cutting a call, and the bot's own tab is still there");

  const scripts = new BrowserScripts();
  const turn = async (codes: string[]) => {
    const script = scripts.take("claude-session", { command, args, cwd: home, env: { ...process.env, ...env } })!;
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
    const texts: string[] = [];
    for (const [index, code] of codes.entries()) {
      const { result } = await ask(index + 1, "tools/call", { name: "js", arguments: { code } });
      texts.push(result?.content?.map((part) => part.text).join("\n") ?? "");
    }
    scripts.keep("claude-session", script);
    return texts;
  };
  const [first] = await turn([`let kept = await cua.createBrowserTab("1", "${site.url}kept");`]);
  assert.match(first!, /interface PlaywrightAPI/);
  const [after, again] = await turn(["await kept.getAXState();", "await cua.rewriteDocumentation();"]);
  assert.match(after!, /button Agree/);
  assert(after!.length < 2000, "the second turn does not explain the API again");
  assert.match(again!, /interface PlaywrightAPI/);
  scripts.close();
  console.log(
    `ok a Claude turn's tab variable works in the next turn, and the API is explained once: ${first!.length} characters, then ${after!.length}`,
  );
} finally {
  runtime.kill();
  site.stop(true);
  await server.stop(true);
  await app.close();
  await rm(home, { recursive: true, force: true });
}
process.exit(0);
