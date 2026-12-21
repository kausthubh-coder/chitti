import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { openEventLog } from "../events/eventLog.ts";
import { createToolGateway } from "../tools/gateway.ts";
import { pageUrl, pdfPageCount } from "./makePdf.logic.ts";
import { makePdfTool } from "./makePdf.ts";
import { renderPdf, withConfinedPage } from "./renderPdf.ts";

const home = realpathSync(mkdtempSync(join(tmpdir(), "chitti-pdf-e2e-")));
const chittiHome = join(home, ".chitti");
const root = join(home, "dev", "career-ops");
const page = join(root, "output", "acme");
for (const dir of [join(chittiHome, "bots", "jobs"), join(root, "css"), join(root, "img"), page, join(home, "outside")])
  mkdirSync(dir, { recursive: true });
writeFileSync(join(home, "outside", "secret.txt"), "OUTSIDE-SECRET");
symlinkSync(join(home, "outside", "secret.txt"), join(root, "leak.txt"));
writeFileSync(join(root, "css", "cv.css"), "h1 { color: rgb(1, 2, 3); } .next { break-before: page; }");
writeFileSync(
  join(root, "img", "dot.png"),
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  ),
);

const canaryHits: string[] = [];
const canary = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(req, server) {
    canaryHits.push(req.url);
    if (server.upgrade(req)) return;
    return new Response("CANARY", { headers: { "access-control-allow-origin": "*" } });
  },
  websocket: { message() {} },
});
const canaryUrl = `http://127.0.0.1:${canary.port}`;

writeFileSync(
  join(page, "cv.html"),
  `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="../../css/cv.css">
<style>@page { size: 5in 7in; margin: 0.5in; } html { background: rgb(0, 0, 255); }</style></head><body>
<h1>Résumé</h1><img id="dot" src="../../img/dot.png" width="40" height="40">
<p class="next">Second page</p></body></html>`,
);
writeFileSync(join(page, "plain.html"), "<!doctype html><p>No page size here.</p>");
writeFileSync(
  join(page, "probe.html"),
  `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="../../css/cv.css"></head><body>
<h1>Probe</h1>
<img id="dot" src="../../img/dot.png">
<img id="canaryImg" src="${canaryUrl}/img.png">
<img id="localhostImg" src="http://localhost:${canary.port}/img.png">
<iframe id="canaryFrame" src="${canaryUrl}/frame"></iframe>
<iframe id="hosts" src="file:///etc/hosts"></iframe>
<img id="fileImg" src="file://${join(root, "img", "dot.png")}">
<script>
  const outcome = (promise) => promise.then((r) => "reached " + r.status, (e) => "failed " + e.name);
  const socket = () => new Promise((resolve) => {
    const ws = new WebSocket("ws://127.0.0.1:${canary.port}/ws");
    ws.onopen = () => resolve("reached");
    ws.onerror = () => resolve("failed");
  });
  window.probe = Promise.all([
    outcome(fetch("${canaryUrl}/fetch", { mode: "no-cors" })),
    outcome(fetch("http://localhost:${canary.port}/fetch", { mode: "no-cors" })),
    outcome(fetch("https://example.com/", { mode: "no-cors" })),
    outcome(fetch("http://example.com/", { mode: "no-cors" })),
    outcome(fetch("/leak.txt")),
    outcome(fetch("/.git/config")),
    outcome(fetch("../../css/cv.css")),
    socket(),
  ]);
</script></body></html>`,
);

const groupGone = (pid: number) => {
  try {
    process.kill(-pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ESRCH";
  }
};
const chromeLeft = (profile: string) =>
  execFileSync("ps", ["-axww", "-o", "pid=,command="], { encoding: "utf8" })
    .split("\n")
    .filter((line) => line.includes(profile));
function assertCleanedUp(chrome: { pid: number; profile: string } | null) {
  assert.ok(chrome, "Chrome started");
  assert.ok(groupGone(chrome.pid), `Chrome's process group ${chrome.pid} is gone`);
  assert.deepEqual(chromeLeft(chrome.profile), []);
  assert.equal(existsSync(chrome.profile), false, "the temporary profile is deleted");
}

function pdfStreams(pdf: Uint8Array) {
  const text = Buffer.from(pdf).toString("latin1");
  const streams: string[] = [];
  for (const match of text.matchAll(/stream\r?\n/g)) {
    const start = match.index + match[0].length;
    const end = text.indexOf("endstream", start);
    try {
      streams.push(inflateSync(Buffer.from(text.slice(start, end), "latin1")).toString("latin1"));
    } catch {}
  }
  return streams.join("\n");
}

try {
  const log = openEventLog(join(home, "events.sqlite"));
  log.append({
    type: "bot.created",
    bot: {
      id: "jobs",
      name: "Jobs",
      color: "blue",
      blob: 0,
      about: "",
      task: "",
      apps: [],
      skills: [],
      createdAt: 0,
      screenAccess: { browser: true, mac: true, downloads: "ask", scripts: { folders: [root] } },
    },
  });
  const gateway = createToolGateway("http://127.0.0.1:1", [makePdfTool({ log, botsHome: chittiHome, userHome: home })]);
  const { url, token } = gateway.endpoint("jobs", "worker", "primary");
  const makePdf = async (args: { html: string; pdf: string }) => {
    const response = await gateway.handle(
      new Request(url, {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "make_pdf", arguments: args },
        }),
      }),
    );
    const { result } = await response.json();
    return { text: result.content[0].text as string, isError: result.isError as boolean };
  };

  const cv = await makePdf({ html: join(page, "cv.html"), pdf: join(page, "cv.pdf") });
  const cvPdf = readFileSync(join(page, "cv.pdf"));
  assert.equal(cv.isError, false, cv.text);
  assert.match(cv.text, new RegExp(`^Saved ${join(page, "cv.pdf")}: 2 pages, \\d+ KB\\.$`));
  assert.equal(pdfPageCount(cvPdf), 2);
  assert.equal(cvPdf.subarray(0, 5).toString(), "%PDF-");
  const boxes = [...cvPdf.toString("latin1").matchAll(/\/MediaBox \[([^\]]*)\]/g)].map((m) => m[1]!.trim());
  assert.deepEqual(boxes, ["0 0 360 504", "0 0 360 504"], "the page's own @page size is used");
  const content = pdfStreams(cvPdf);
  assert.match(content, /\b0 0 1 rg\b/, "the blue page background is printed");
  assert.match(content, /\/X\d+ Do|\/Im\d+ Do|\bDo\b/, "the relative image is drawn");
  assert.doesNotMatch(content, /file:|about:blank|chitti-pdf/, "no header or footer with the URL");
  console.log(`ok   ${cv.text}`);

  const plain = await makePdf({ html: join(page, "plain.html"), pdf: join(chittiHome, "bots", "jobs", "plain.pdf") });
  assert.equal(plain.isError, false, plain.text);
  const plainBoxes = [
    ...readFileSync(join(chittiHome, "bots", "jobs", "plain.pdf"))
      .toString("latin1")
      .matchAll(/\/MediaBox \[([^\]]*)\]/g),
  ].map((m) => m[1]!.trim());
  assert.deepEqual(plainBoxes, ["0 0 612 792"], "US Letter when the page sets no size");
  console.log(`ok   ${plain.text}`);

  let probeChrome: { pid: number; profile: string } | null = null;
  const seen = await withConfinedPage(
    {
      root,
      signal: AbortSignal.timeout(30_000),
      started: (chrome) => {
        probeChrome = chrome;
      },
    },
    async (confined) => {
      await confined.open(pageUrl(["output", "acme", "probe.html"]));
      return confined.evaluate<{
        probe: string[];
        h1: string;
        dot: number;
        canaryImg: number;
        localhostImg: number;
        fileImg: number;
        hosts: string;
      }>(`(async () => {
        const probe = await window.probe;
        const hosts = document.getElementById("hosts");
        let hostsText;
        try { hostsText = hosts.contentWindow.location.href + " | " + hosts.contentDocument.documentElement.textContent; }
        catch (error) { hostsText = "cross-origin: " + error.name; }
        const img = (id) => document.getElementById(id).naturalWidth;
        return { probe, h1: getComputedStyle(document.querySelector("h1")).color, dot: img("dot"),
          canaryImg: img("canaryImg"), localhostImg: img("localhostImg"), fileImg: img("fileImg"), hosts: hostsText };
      })()`);
    },
  );
  await Bun.sleep(500);
  assert.deepEqual(canaryHits, [], "the canary on another 127.0.0.1 port got no request");
  assert.equal(seen.h1, "rgb(1, 2, 3)", "the relative stylesheet loaded");
  assert.equal(seen.dot, 1, "the relative image loaded");
  assert.deepEqual(seen.probe, [
    "failed TypeError",
    "failed TypeError",
    "failed TypeError",
    "failed TypeError",
    "reached 404",
    "failed TypeError",
    "reached 200",
    "failed",
  ]);
  assert.equal(seen.canaryImg, 0);
  assert.equal(seen.localhostImg, 0);
  assert.equal(seen.fileImg, 0, "a file: image doesn't load");
  assert.equal(seen.hosts, "about:blank | ", "the file:///etc/hosts frame shows nothing");
  assertCleanedUp(probeChrome);
  console.log("ok   canary got 0 requests; example.com, ws, file: and the symlink out were all refused");
  console.log("ok   Chrome and its profile are gone after a render");

  writeFileSync(join(page, "spin.html"), "<!doctype html><p>spin</p><script>for (;;) {}</script>");
  let spinChrome: { pid: number; profile: string } | null = null;
  const started = Date.now();
  await assert.rejects(
    renderPdf({
      root,
      html: join(page, "spin.html"),
      signal: AbortSignal.timeout(3000),
      started: (chrome) => {
        spinChrome = chrome;
      },
    }),
    (error: Error) => error.name === "TimeoutError",
  );
  assert.ok(Date.now() - started < 10_000, "the timeout stops it promptly");
  assertCleanedUp(spinChrome);
  console.log(`ok   a page that never finishes is stopped after ${Date.now() - started} ms; Chrome and profile gone`);
  console.log("make_pdf e2e: pass");
} finally {
  canary.stop(true);
  rmSync(home, { recursive: true, force: true });
}
