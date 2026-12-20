import { strict as assert } from "node:assert";
import { mkdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { BrowserMessage, Command } from "@chitti/core/protocol";
import { createChitti } from "../../apps/server/src/app.ts";
import { FakeHarness } from "../../apps/server/src/harness/fakeHarness.ts";
import { startHttp } from "../../apps/server/src/http/server.ts";
import { trustLocal } from "../../apps/server/src/http/whoIs.ts";
import { chittiChrome } from "../../apps/server/src/logins/chittiChrome.ts";
import { createBrowsers } from "../../apps/server/src/screen/browsers.ts";

const home = resolve(".verify", `browser-e2e-${process.pid}`);
await mkdir(home, { recursive: true });
const fixture = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: (req) =>
    new URL(req.url).pathname === "/static"
      ? new Response(
          '<!doctype html><title>Static page</title><h1>Nothing moves here</h1><button id="hit" style="font-size:40px" onclick="this.textContent=\'Clicked\'">Continue</button>',
          {
            headers: { "content-type": "text/html" },
          },
        )
      : new Response(
          `<!doctype html><title>Browser input proof</title><style>body{font:20px system-ui;padding:40px}button,input{font:inherit;padding:16px}main{height:2000px}</style><main><h1>Browser input proof</h1><button id="hit" onclick="this.textContent='Clicked'">Continue</button><form id="form" onsubmit="event.preventDefault();this.dataset.sent='yes'"><input id="notes" aria-label="Notes"></form><a href="/next">Next</a><p id="tick"></p></main><script>setInterval(()=>document.querySelector('#tick').textContent=String(Date.now()),100)</script>`,
          { headers: { "content-type": "text/html" } },
        ),
});
const fixtureUrl = `http://127.0.0.1:${fixture.port}`;
const legacy = chittiChrome({ profileDir: join(home, "chrome") });
const app = createChitti({
  home,
  toolsBaseUrl: "http://127.0.0.1:0",
  harnesses: { codex: new FakeHarness("codex", 5) },
});
const server = startHttp({
  port: 0,
  host: "127.0.0.1",
  webDist: join(home, "none"),
  version: "browser-test",
  chitti: app,
  whoIs: trustLocal,
});
const api = `http://127.0.0.1:${server.port}`;
const sockets: WebSocket[] = [];
const controllers = new Set<{ close(): void }>();
const temporary = createBrowsers({ home: join(home, "idle"), idleMs: 1 });
const command = (value: Command) => {
  const receipt = app.dispatch(crypto.randomUUID(), value);
  assert(receipt.ok, JSON.stringify(receipt));
};
async function until(check: () => boolean | Promise<boolean>, label: string) {
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await Bun.sleep(50);
  }
  throw new Error(`Timed out: ${label}`);
}
async function callTool(app: ReturnType<typeof createChitti>, name: string, args: object) {
  const { url, token } = app.gateway.endpoint("school", "worker");
  const response = await app.gateway.handle(
    new Request(url, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({ id: 1, method: "tools/call", params: { name, arguments: args } }),
    }),
  );
  return (await response.json()).result;
}
async function delayedApproval() {
  const start = () =>
    createChitti({
      home: join(home, "delayed"),
      toolsBaseUrl: "http://127.0.0.1:0",
      headlessChrome: true,
      harnesses: { codex: new FakeHarness("codex", 5) },
    });
  let service = start();
  try {
    assert(service.dispatch(crypto.randomUUID(), { type: "bot.create", id: "school", about: "", apps: [] }).ok);
    const chrome = await service.browsers.chromeFor("school");
    const tab = await chrome.open(`${fixtureUrl}/static`);
    await until(async () => (await chrome.textOf(tab)).includes("Continue"), "approval page");
    const ask = await callTool(service, "request_approval", {
      title: "Continue?",
      action: "submit",
      details: [],
      confirm: "Continue",
      screen_action: { kind: "tab", origin: fixtureUrl, control: "Continue" },
    });
    assert.equal(ask.isError, false, ask.content[0].text);
    const card = Object.values(service.log.state().cards).at(-1)!;
    const later = Date.now() + 12 * 60_000;
    await service.browsers.sweep(later);
    assert(await chrome.running(), "Idle cleanup closed a tab awaiting approval");
    await service.close({ restarting: true });
    service = start();
    const adopted = await service.browsers.peek("school");
    assert(adopted && adopted.pid === chrome.pid, "Restart lost the reviewed browser");
    assert(
      service.dispatch(crypto.randomUUID(), {
        type: "card.answer",
        botId: "school",
        itemId: card.id,
        answer: { type: "approve" },
      }).ok,
    );
    await service.browsers.sweep(later);
    assert(await adopted.running(), "Lost tab before dispatch");
    const click = await callTool(service, "perform_screen_approval", { approval_id: card.id });
    assert.equal(click.isError, false, click.content[0].text);
    assert.match(await adopted.textOf(tab), /Clicked/);
    assert.equal((await callTool(service, "perform_screen_approval", { approval_id: card.id })).isError, true);
    await service.browsers.sweep(later);
    assert(!(await adopted.running()), "Idle browser stayed open after dispatch");
    console.log("ok delayed approval survives idle cleanup and restart, clicks once and releases Chrome");
  } finally {
    await service.close();
  }
}
try {
  await delayedApproval();
  const original = await legacy.open(fixtureUrl);
  const source = await legacy.connect(original);
  controllers.add(source);
  await source.send("Network.setCookie", {
    name: "chitti-test-session",
    value: "copied-session",
    url: fixtureUrl,
    expires: Date.now() / 1000 + 3600,
  });
  source.close();
  assert(await legacy.running());
  for (const id of ["school", "research"]) command({ type: "bot.create", id, about: "Browser verification", apps: [] });
  const [school, research] = await Promise.all([app.browsers.chromeFor("school"), app.browsers.chromeFor("research")]);
  assert.notEqual(school.endpoint, research.endpoint);
  assert.equal(school.profileDir, join(home, "browsers", "school"));
  assert.equal(await app.browsers.chromeFor("school"), school);
  const schoolTarget = await school.open(fixtureUrl);
  const schoolPage = await school.connect(schoolTarget);
  controllers.add(schoolPage);
  const tool = callTool.bind(null, app);
  await until(
    async () =>
      Boolean(
        (
          await schoolPage.send<{ result: { value: boolean } }>("Runtime.evaluate", {
            expression: "!!document.querySelector('#notes')",
          })
        ).result.value,
      ),
    "review form",
  );
  await schoolPage.send("Runtime.evaluate", {
    expression: "document.querySelector('#tick').setAttribute('role','timer')",
  });
  for (const change of ["mismatch", "edited", "navigated", "unchanged"]) {
    await schoolPage.send("Runtime.evaluate", { expression: "document.querySelector('#notes').value='Blue'" });
    const ask = await tool("request_approval", {
      title: "Confirm Blue?",
      action: "submit",
      preview: change === "mismatch" ? "Green" : "Blue",
      details: [],
      confirm: "Confirm",
      screen_action: { kind: "tab", origin: fixtureUrl, control: "Continue" },
    });
    if (change === "mismatch") {
      assert.equal(ask.isError, true);
      assert.match(ask.content[0].text, /visible field differs/);
      assert.equal(Object.keys(app.log.state().cards).length, 0);
      continue;
    }
    assert.equal(ask.isError, false, ask.content[0].text);
    const card = Object.values(app.log.state().cards).at(-1)!;
    assert(card.card.type === "approval" && card.card.execution?.review);
    if (change === "edited")
      await schoolPage.send("Runtime.evaluate", { expression: "document.querySelector('#notes').value='Green'" });
    if (change === "navigated")
      await schoolPage.send("Runtime.evaluate", { expression: "history.pushState({},'', '/other')" });
    command({ type: "card.answer", botId: "school", itemId: card.id, answer: { type: "approve" } });
    const click = await tool("perform_screen_approval", { approval_id: card.id });
    assert.equal(click.isError, change !== "unchanged", click.content[0].text);
    const label = await schoolPage.send<{ result: { value: string } }>("Runtime.evaluate", {
      expression: "document.querySelector('#hit').textContent",
    });
    assert.equal(label.result.value, change === "unchanged" ? "Clicked" : "Continue");
  }
  await schoolPage.send("Runtime.evaluate", {
    expression:
      "history.replaceState({},'', '/');document.querySelector('#notes').value='';document.querySelector('#hit').textContent='Continue'",
  });
  console.log("ok Chrome declined changed values and same-site navigation and clicked only the unchanged page");
  const researchTarget = await research.open(fixtureUrl.replace("127.0.0.1", "localhost"));
  const researchPage = await research.connect(researchTarget);
  controllers.add(researchPage);
  const cookies = await schoolPage.send<{ cookies: { name: string; value: string }[] }>("Network.getCookies", {
    urls: [fixtureUrl],
  });
  assert(cookies.cookies.some((c) => c.name === "chitti-test-session" && c.value === "copied-session"));
  assert(!(await legacy.running()));
  console.log("ok closed the live shared Chrome, then copied its persistent cookie into a new per-bot profile");
  console.log(`ok two independent Chromes: school ${school.endpoint}, research ${research.endpoint}`);
  const ws = new WebSocket(`ws://127.0.0.1:${server.port}/browser/school?width=390`);
  sockets.push(ws);
  type Frame = Extract<BrowserMessage, { type: "frame" }>;
  const displayed = new Map<WebSocket, Frame>();
  const hold = async (socket: WebSocket) => {
    const previous = displayed.get(socket)?.viewId;
    const takeover = app.log.state().takeOvers["browser:school"]!;
    const claim = { type: "hold", claimId: crypto.randomUUID(), epoch: takeover.epoch, takeoverSeq: takeover.seq };
    socket.send(JSON.stringify(claim));
    await until(
      () => !!displayed.get(socket)?.viewId && displayed.get(socket)?.viewId !== previous,
      "new picture with control",
    );
    return claim;
  };
  const input = (socket: WebSocket, event: object) => {
    const { targetId, viewId } = displayed.get(socket)!;
    assert.ok(viewId);
    const message = JSON.stringify({ targetId, viewId, ...event });
    socket.send(message);
    return message;
  };
  let frame: Frame | null = null;
  ws.onmessage = (event) => {
    const message = JSON.parse(String(event.data)) as BrowserMessage;
    if (message.type === "frame") {
      frame = message;
      displayed.set(ws, message);
    }
  };
  await until(() => Boolean(frame), "first live frame");
  const read = async <T>(expression: string): Promise<T> =>
    (await schoolPage.send<{ result: { value: T } }>("Runtime.evaluate", { expression, returnByValue: true })).result
      .value;
  const point = await read<{ x: number; y: number }>(
    `(()=>{const r=document.querySelector('#hit').getBoundingClientRect();return{x:(r.x+r.width/2)/innerWidth,y:(r.y+r.height/2)/innerHeight}})()`,
  );
  ws.send(JSON.stringify({ type: "click", ...point }));
  await Bun.sleep(250);
  assert.equal(await read("document.querySelector('#hit').textContent"), "Continue");
  let framesForSecondViewer = 0;
  const secondViewer = new WebSocket(`ws://127.0.0.1:${server.port}/browser/school?width=1440`);
  sockets.push(secondViewer);
  const updates: string[] = [];
  secondViewer.onmessage = (event) => {
    const message = JSON.parse(String(event.data)) as BrowserMessage;
    if (message.type === "frame") {
      updates.push(message.data);
      framesForSecondViewer++;
    }
  };
  await until(() => framesForSecondViewer > 2, "second viewer receives live frames");
  const slow = new WebSocket(`ws://127.0.0.1:${server.port}/browser/school?width=1440&ack=1`);
  sockets.push(slow);
  const slowFrames: string[] = [];
  slow.onmessage = (event) => {
    const message = JSON.parse(String(event.data)) as BrowserMessage;
    if (message.type === "frame" && message.acknowledge) slowFrames.push(message.data);
  };
  await until(() => slowFrames.length >= 2, "slow viewer gets two frames");
  const before = framesForSecondViewer;
  await until(() => framesForSecondViewer > before + 4, "fast viewer keeps receiving frames");
  assert.equal(slowFrames.length, 2);
  const latestIndex = updates.length - 1;
  slow.send(JSON.stringify({ type: "frame.received" }));
  await until(() => slowFrames.length >= 3, "slow viewer catches up");
  await until(() => updates.indexOf(slowFrames[2]!, latestIndex) >= 0, "slow viewer skips the obsolete frames");
  slow.close();
  secondViewer.close();
  const previousFrame = frame;
  await until(() => frame !== previousFrame, "first viewer stays live after second viewer closes");
  console.log("ok simultaneous viewers share a stream; closing either viewer keeps the other live");
  command({ type: "screen.take", botId: "school", itemId: null, screen: "tab" });
  assert.equal(app.log.state().leases["browser:school"]?.holder, "you");
  assert.equal(app.log.state().leases.desktop, undefined);
  assert(app.leases.acquire("apps", "research").ok);
  const firstClaim = await hold(ws);
  input(ws, { type: "click", targetId: researchTarget.id, ...point });
  await Bun.sleep(250);
  assert.equal(await read("document.querySelector('#hit').textContent"), "Continue");
  const firstClick = input(ws, { type: "click", targetId: schoolTarget.id, ...point });
  await until(
    async () => (await read("document.querySelector('#hit').textContent")) === "Clicked",
    "stream click landed",
  );
  const inputPoint = await read<{ x: number; y: number }>(
    `(()=>{const r=document.querySelector('#notes').getBoundingClientRect();return{x:(r.x+r.width/2)/innerWidth,y:(r.y+r.height/2)/innerHeight}})()`,
  );
  input(ws, { type: "click", ...inputPoint });
  input(ws, { type: "text", text: "hello from Chitti" });
  await until(
    async () => (await read("document.querySelector('#notes').value")) === "hello from Chitti",
    "stream typing landed",
  );
  input(ws, { type: "key", key: "Enter" });
  await until(async () => (await read("document.querySelector('#form').dataset.sent")) === "yes", "Enter submitted");
  input(ws, { type: "scroll", x: 0.5, y: 0.5, deltaX: 0, deltaY: 400 });
  await until(async () => (await read<number>("scrollY")) > 0, "stream scroll landed");
  const beforeNavigation = displayed.get(ws)?.viewId;
  await schoolPage.send("Page.navigate", { url: `${fixtureUrl}/next` });
  await until(async () => (await read<string>("location.pathname")) === "/next", "next page");
  await until(
    () =>
      !!displayed.get(ws)?.viewId &&
      displayed.get(ws)?.viewId !== beforeNavigation &&
      displayed.get(ws)!.url.endsWith("/next"),
    "control follows same-tab navigation",
  );
  ws.send(firstClick);
  await Bun.sleep(100);
  assert.equal(await read("document.querySelector('#hit').textContent"), "Continue");
  input(ws, { type: "back" });
  await until(async () => (await read<string>("location.pathname")) === "/", "back navigation");
  command({ type: "screen.give", botId: "school", heldMs: 1000, cancel: false });
  console.log(
    "ok watch input denied; take-over click, typing, Enter, scroll and back reached Chrome; desktop stayed free",
  );
  const idle = await temporary.chromeFor("idle");
  const unwatch = temporary.watch("idle");
  await temporary.sweep(Date.now() + 1000);
  assert(await idle.running());
  unwatch();
  await temporary.sweep(Date.now() + 1000);
  await until(async () => !(await idle.running()), "idle browser closed");
  console.log("ok a viewer keeps Chrome open; idle sweep closes it after the viewer leaves");
  command({ type: "screen.take", botId: "school", itemId: null, screen: "tab" });
  await schoolPage.send("Runtime.evaluate", {
    expression: "document.querySelector('#hit').textContent='Continue';scrollTo(0,0)",
  });
  ws.send(JSON.stringify(firstClaim));
  ws.send(firstClick);
  await Bun.sleep(150);
  assert.equal(await read("document.querySelector('#hit').textContent"), "Continue");
  const nextClaim = await hold(ws);
  ws.send(firstClick);
  await Bun.sleep(150);
  assert.equal(await read("document.querySelector('#hit').textContent"), "Continue");
  assert.notEqual(firstClaim.takeoverSeq, nextClaim.takeoverSeq);
  console.log("ok old input stayed inert through navigation and a later takeover on the same tab");
  ws.close();
  await Bun.sleep(10_200);
  assert.equal(app.log.state().leases["browser:school"], undefined);
  console.log("ok disconnected control returns the browser lease after ten seconds");
  await schoolPage.send("Page.navigate", { url: `${fixtureUrl}/static` });
  await Bun.sleep(1500);
  const rejoin = async (width: number) => {
    const viewer = new WebSocket(`ws://127.0.0.1:${server.port}/browser/school?width=${width}`);
    sockets.push(viewer);
    let got: Extract<BrowserMessage, { type: "frame" }> | null = null;
    viewer.onmessage = (event) => {
      const message = JSON.parse(String(event.data)) as BrowserMessage;
      if (message.type === "frame" && message.url.endsWith("/static")) got = message;
    };
    const deadline = Date.now() + 3000;
    while (!got && Date.now() < deadline) await Bun.sleep(50);
    viewer.close();
    await Bun.sleep(300);
    return got;
  };
  assert(await rejoin(640), "first viewer of a static page gets a frame");
  assert(await rejoin(1440), "a viewer joining a static page after the last one left gets a frame");
  console.log("ok a viewer who joins a page that isn't changing still gets a picture right away");
  command({ type: "screen.take", botId: "school", itemId: null, screen: "tab" });
  const driver = new WebSocket(`ws://127.0.0.1:${server.port}/browser/school?width=1440`);
  sockets.push(driver);
  const framesAt: number[] = [];
  driver.onmessage = (event) => {
    const message = JSON.parse(String(event.data)) as BrowserMessage;
    if (message.type === "frame") {
      displayed.set(driver, message);
      framesAt.push(Date.now());
    }
  };
  await until(() => framesAt.length > 0, "driver's first frame of the static page");
  await hold(driver);
  await Bun.sleep(1500);
  const staticPoint = await read<{ x: number; y: number }>(
    `(()=>{const r=document.querySelector('#hit').getBoundingClientRect();return{x:(r.x+r.width/2)/innerWidth,y:(r.y+r.height/2)/innerHeight}})()`,
  );
  const clickedAt = Date.now();
  input(driver, { type: "click", ...staticPoint });
  await until(async () => (await read("document.querySelector('#hit').textContent")) === "Clicked", "static click");
  await Bun.sleep(800);
  assert(
    framesAt.filter((at) => at >= clickedAt).length >= 2,
    `after a click on a still page the viewer gets the hover frame and the clicked frame, got ${framesAt.filter((at) => at >= clickedAt).length}`,
  );
  driver.close();
  command({ type: "screen.give", botId: "school", heldMs: 1000, cancel: false });
  console.log("ok a click on a page that then sits still shows its result, not the frame before it");
  const recovered = createBrowsers({ home });
  try {
    const recoveredChrome = await recovered.peek("school");
    assert.equal(recoveredChrome?.endpoint, school.endpoint);
    assert(await recoveredChrome?.running());
    console.log("ok a new browser manager adopts the Chrome still running on that bot's profile and port");
  } finally {
    await recovered.close();
  }
  const invalid = new WebSocket(`ws://127.0.0.1:${server.port}/browser/research?width=390`);
  sockets.push(invalid);
  await new Promise<void>((resolve) => {
    invalid.onopen = () => resolve();
  });
  invalid.send("not json");
  await new Promise<void>((resolve, reject) => {
    invalid.onclose = () => resolve();
    setTimeout(() => reject(new Error("invalid socket stayed open")), 2000).unref();
  });
  assert((await fetch(`${api}/api/health`)).ok);
  console.log("ok malformed browser input closes only its socket");
  const guard = async () => {
    const { token } = app.gateway.endpoint("school", "worker");
    return fetch(`${api}/mcp`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ method: "screen/guard", params: { surface: "browser", wait: false } }),
    });
  };
  const tab = await school.open("about:blank");
  const renderer = await school.connect(tab);
  controllers.add(renderer);
  assert((await guard()).ok);
  await renderer.send("Page.navigate", { url: `${fixtureUrl}/static` });
  await until(
    async () => (await school.targets()).some((p) => p.id === tab.id && p.url.endsWith("/static")),
    "GET navigation",
  );
  await renderer.send("Inspector.enable");
  let crashed = false;
  renderer.on("Inspector.targetCrashed", () => {
    crashed = true;
  });
  void renderer.send("Page.crash").catch(() => {});
  await until(() => crashed, "Chrome reports the renderer crashed");
  const recovery = await guard();
  assert.deepEqual(await recovery.json(), { error: "Chitti reopened the tab. Look at the page again before acting." });
  const reopened = (await school.targets()).find((p) => p.id !== tab.id && p.url === `${fixtureUrl}/static`);
  assert(reopened);
  assert(!(await school.targets()).some((p) => p.id === tab.id));
  assert.match(await school.textOf(reopened), /Nothing moves here/);
  assert((await guard()).ok);
  console.log("ok a crashed renderer was reopened at its original URL through the bot's MCP screen guard");
} finally {
  for (const ws of sockets) ws.close();
  for (const c of controllers) c.close();
  server.stop(true);
  await temporary.close();
  await legacy.quit();
  await app.close();
  fixture.stop(true);
  await rm(home, { recursive: true, force: true });
}
