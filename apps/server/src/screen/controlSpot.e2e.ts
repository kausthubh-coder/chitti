import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chittiChrome } from "../logins/chittiChrome.ts";
import { controlSpot } from "./controlSpot.ts";

const field = "<label>Code<input id=want name=code style='width:200px'></label>";
const pages: Record<string, string> = {
  "/label": field,
  "/star": "<label>Code *: <input id=want></label><label>Postal code<input></label>",
  "/button": "<button id=want>Verify</button><p>Verify</p>",
  "/long": `<div style="height:4000px">Terms</div>${field}`,
  "/edge": `<div style="position:absolute;right:0;top:300px">${field}</div>`,
  "/frame": `<div style="height:120px"></div><iframe src="/label" width=500 height=120 style="border:7px solid"></iframe>`,
  "/twins": "<label>Code<input></label><label>Code<input></label>",
  "/hidden": "<label>Code<input style='display:none'></label>",
  "/none": "<p>Code</p>",
};
const site = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: (request) =>
    new Response(`<!doctype html><style>body{margin:0}</style>${pages[new URL(request.url).pathname] ?? ""}`, {
      headers: { "content-type": "text/html" },
    }),
});
const dir = await mkdtemp(join(tmpdir(), "chitti-spot-"));
const chrome = chittiChrome({ profileDir: join(dir, "chrome"), headless: true });
const REAL = `(() => {
  const frame = document.querySelector("iframe");
  const box = (frame?.contentDocument ?? document).getElementById("want").getBoundingClientRect();
  const outer = frame?.getBoundingClientRect();
  return { x: (box.x + (frame ? outer.x + frame.clientLeft : 0)) / innerWidth, y: (box.y + (frame ? outer.y + frame.clientTop : 0)) / innerHeight, width: box.width / innerWidth, height: box.height / innerHeight };
})()`;
try {
  for (const path of Object.keys(pages)) {
    const tab = await chrome.open(`http://127.0.0.1:${site.port}${path}`);
    const cdp = await chrome.connect(tab, AbortSignal.timeout(20_000));
    await cdp.send("Runtime.evaluate", {
      expression: "new Promise((done) => document.readyState === 'complete' ? done() : addEventListener('load', done))",
      awaitPromise: true,
    });
    const spot = await controlSpot(cdp, path === "/button" ? "Verify" : "Code");
    if (["/twins", "/hidden", "/none"].includes(path)) assert.equal(spot, null, `${path} has no one control to show.`);
    else {
      const { result } = await cdp.send<{ result: { value: object } }>("Runtime.evaluate", {
        expression: REAL,
        returnByValue: true,
      });
      assert.deepEqual(spot, result.value, path);
      assert(spot && spot.x >= 0 && spot.y >= 0 && spot.x + spot.width <= 1 && spot.y + spot.height <= 1, path);
    }
    console.log(`${path}: ${JSON.stringify(spot)}`);
    cdp.close();
  }
  console.log("Every control was found where it is, and unclear ones were left out.");
} finally {
  await chrome.quit();
  site.stop(true);
  await rm(dir, { recursive: true, force: true });
}
