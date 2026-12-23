import { strict as assert } from "node:assert";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createChitti } from "../app.ts";
import { browserServer, withScreenLease } from "../harness/browserUse.logic.ts";
import { prepareCodexHome } from "../harness/codex/codexHome.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import { startHttp } from "../http/server.ts";
import { trustLocal } from "../http/whoIs.ts";
import { startCloudConsole } from "../maps/cloudConsoleFixture.ts";
import { browserUseFolder } from "../screen/browserUse.ts";
import { KEY_HIDDEN } from "./serviceKeys.logic.ts";

const out = resolve(".agents/reports/save-key/runtime");
await mkdir(out, { recursive: true });
const home = await mkdtemp(join(tmpdir(), "chitti-keys-"));
const codexHome = prepareCodexHome(join(home, "codex"));
assert(codexHome.cuaRepl, "ChatGPT's computer use plugin is installed on this Mac");
const cloud = startCloudConsole({ accounts: ["rowan@example.test"] });
Object.assign(cloud.state, { terms: true, project: "Chitti Maps", billing: true, apis: ["places-new"] });
let kept: string | null = null;
const app = createChitti({
  home,
  toolsBaseUrl: "http://127.0.0.1:0",
  harnesses: { codex: new FakeHarness("codex", 60_000) },
  browse: true,
  headlessChrome: true,
  mapsConsole: cloud.url,
  maps: {
    key: {
      read: async () => kept,
      write: async (key) => {
        kept = key;
      },
    },
    fetch: cloud.google,
  },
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
const endpoint = { ...app.gateway.endpoint("probe", "manager"), url: `http://127.0.0.1:${server.port}/mcp` };
const pinned = browserServer(codexHome.cuaRepl, join(browserUseFolder(home), "probe.sock"));
assert(pinned);
const { command, args, env } = withScreenLease(pinned, endpoint, "browser");
const runtime = Bun.spawn([command, ...args], {
  stdin: "pipe",
  stdout: "pipe",
  stderr: "inherit",
  env: { ...process.env, ...env },
});
type Part = { type: string; text?: string; data?: string };
type Reply = { id?: number; method?: string; result?: { content?: Part[]; isError?: boolean } };
const replies = new Map<number, (reply: Reply) => void>();
let heard = "";
void (async () => {
  let buffer = "";
  for await (const chunk of runtime.stdout.pipeThrough(new TextDecoderStream())) {
    buffer += chunk;
    const lines = buffer.split("\n");
    buffer = lines.pop()!;
    for (const line of lines) {
      heard += line;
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
    new Promise<Reply>((done) => replies.set(mine, done)),
    Bun.sleep(30_000).then(() => {
      throw new Error(`${method} did not answer`);
    }),
  ]);
}
async function js(code: string) {
  const { result } = await send("tools/call", { name: "js", arguments: { code } });
  const text = result?.content?.map((part) => part.text ?? "").join("\n") ?? "";
  assert(!result?.isError, text);
  return { text, pictures: result?.content?.filter((part) => part.type === "image") ?? [] };
}
async function saveKey(input: object) {
  const response = await fetch(endpoint.url, {
    method: "POST",
    headers: { authorization: `Bearer ${endpoint.token}`, "content-type": "application/json" },
    body: JSON.stringify({ id: 1, method: "tools/call", params: { name: "save_key", arguments: input } }),
  });
  const text = await response.text();
  heard += text;
  return JSON.parse(text).result.content[0].text as string;
}
const ok = (label: string) => console.log(`ok ${label}`);

const SHAPES: Record<string, (key: string) => string> = {
  "text in a row": (key) => `<table><tr><td>Maps</td><td id=k>${key}</td></tr></table>`,
  "text split in pieces": (key) => `<p id=k><span>${key.slice(0, 10)}</span><wbr><span>${key.slice(10)}</span></p>`,
  "a read-only field": (key) => `<label>Your API key <input id=k size=50 readonly value="${key}"></label>`,
  "a text box": (key) => `<textarea id=k cols=60>curl -H "X-Goog-Api-Key: ${key}"</textarea>`,
  "a closed component": (key) =>
    `<my-key id=k></my-key><script>customElements.define("my-key", class extends HTMLElement { connectedCallback() { this.attachShadow({ mode: "closed" }).innerHTML = "<b>${key}</b>"; } })</script>`,
  "a frame": (key) => `<iframe id=k width=600 height=90 srcdoc="<p>${key}</p>"></iframe>`,
  "text that changes later": (key) =>
    `<p id=k>Loading</p><script>setTimeout(() => { k.firstChild.data = "${key}"; }, 300)</script>`,
  "a field filled by a script": (key) =>
    `<label>Your API key <input id=k size=50 readonly></label><script>setTimeout(() => { k.value = "${key}"; }, 300)</script>`,
};
const pageKeys = Object.fromEntries(
  Object.keys(SHAPES).map((name) => [name, `AIzaSy${crypto.randomUUID().replaceAll("-", "")}x`]),
);
const pages = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request) {
    const [, name, twin] = new URL(request.url).pathname.split("/").map(decodeURIComponent);
    const shape = SHAPES[name ?? ""];
    const key = twin ? `AIzaSy${"W".repeat(33)}` : pageKeys[name ?? ""];
    return new Response(
      `<!doctype html><title>Key</title><style>body{font:18px monospace}</style>${shape?.(key!) ?? ""}`,
      {
        headers: { "content-type": "text/html" },
      },
    );
  },
});

try {
  await send("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: { elicitation: {} },
    clientInfo: { name: "chitti-e2e", version: "1" },
  });
  runtime.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
  assert(app.dispatch(crypto.randomUUID(), { type: "chat.send", botId: "probe", text: "hold" }).ok);
  await js(`var tab = await cua.createBrowserTab("1", "about:blank");`);
  const look = async (address: string, shot?: string) => {
    await js(`await tab.goto(${JSON.stringify(address)}); await new Promise((r) => setTimeout(r, 900));`);
    const { pictures } = await js("await tab.getScreenshot();");
    const [picture] = pictures;
    assert(picture?.data, "a screenshot came back");
    if (shot) await writeFile(join(out, `${shot}.png`), Buffer.from(picture.data, "base64"));
    return picture.data;
  };
  for (const [name, key] of Object.entries(pageKeys)) {
    const address = `${pages.url}${encodeURIComponent(name)}`;
    const picture = await look(address, name.replaceAll(" ", "-"));
    const read = [
      await js("await tab.getAXState({ disableDiffing: true });"),
      await js(
        `nodeRepl.write(await tab.playwright.evaluate(() => document.documentElement.outerHTML + document.body.innerText + (document.querySelector("#k").value ?? "")))`,
      ),
    ];
    for (const { text } of read) assert(!text.includes(key.slice(0, 14)), `${name}: ${text.slice(0, 400)}`);
    assert((await look(`${address}/twin`)) === picture, `${name}: the picture depends on the key`);
    ok(`${name}: hidden from the page tree, scripts and screenshots`);
  }

  await js(`await tab.goto("${cloud.url}credentials"); await new Promise((r) => setTimeout(r, 500));`);
  const steps = await saveKey({ service: "google-maps" });
  assert.match(steps, /^No key shows on 127\.0\.0\.1 yet\. Steps:/);
  await js(`await tab.playwright.getByRole("button", { name: "Create API key" }).click({});
    await tab.playwright.getByRole("button", { name: "Create", exact: true }).click({});
    await new Promise((r) => setTimeout(r, 700));`);
  await js("await tab.getAXStateAndScreenshot();").then(async ({ pictures }) =>
    writeFile(join(out, "key-created.png"), Buffer.from(pictures[0]!.data!, "base64")),
  );
  const [first] = cloud.secrets;
  const listed = await saveKey({ service: "google-maps" });
  const ref = /^(\w+) "Your API key/m.exec(listed)?.[1];
  assert(ref, listed);
  assert.match(await saveKey({ service: "google-maps", key: ref }), /^saved\. /);
  assert.equal(kept, first);
  ok("save_key reads the key from the dialog's field, tests it and keeps it");

  const answer = await js(
    `var answers = await cua.createBrowserTab("1", "${cloud.url}state"); nodeRepl.write(await answers.playwright.locator("body").innerText({}));`,
  );
  assert(answer.text.includes(KEY_HIDDEN), answer.text);
  ok("a site's own answer, opened as a page, has the key hidden");

  await js(`await tab.playwright.getByRole("button", { name: "Close" }).click({});
    await tab.playwright.getByRole("button", { name: "Show key" }).click({});`);
  const again = await saveKey({ service: "google-maps" });
  const shownRef = /^(\w+) "[^"]*key hidden by Chitti/m.exec(again)?.[1];
  assert(shownRef, again);
  assert.match(await saveKey({ service: "google-maps", key: shownRef }), /^saved\. /);
  ok("and from the row Show key opens; the same key again needs no card");

  await js(`await tab.playwright.getByRole("button", { name: "Create API key" }).click({});
    await tab.playwright.getByRole("button", { name: "Create", exact: true }).click({});
    await new Promise((r) => setTimeout(r, 700));`);
  const second = /^(\w+) "Your API key/m.exec(await saveKey({ service: "google-maps" }))![1]!;
  const replacing = saveKey({ service: "google-maps", key: second });
  const card = await (async () => {
    for (let n = 0; n < 200; n++) {
      const open = Object.values(app.log.state().cards).find(({ status }) => status === "open");
      if (open) return open;
      await Bun.sleep(50);
    }
    throw new Error("no card");
  })();
  assert(card.card.type === "approval");
  assert.equal(card.card.title, "Replace the Google Maps key Chitti uses?");
  await writeFile(join(out, "replace-card-shot.jpg"), (await app.approvalShot(card.id))!);
  assert.equal(kept, first);
  assert(
    app.dispatch(crypto.randomUUID(), {
      type: "card.answer",
      botId: "probe",
      itemId: card.id,
      answer: { type: "decline" },
    }).ok,
  );
  assert.match(await replacing, /^failed\. .*wants to keep the key he has/);
  assert.equal(kept, first);
  ok("a second key asks him first, and No keeps the old one");

  for (const key of [...Object.values(pageKeys), ...cloud.secrets])
    assert(!heard.includes(key.slice(0, 14)), "a key reached the bot");
  ok("nothing the bot heard in this run has any of the made-up keys");
} finally {
  runtime.kill();
  pages.stop(true);
  cloud.stop();
  await server.stop(true);
  await app.close();
  await rm(home, { recursive: true, force: true });
}
process.exit(0);
