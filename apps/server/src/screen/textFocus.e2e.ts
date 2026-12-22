import { deepStrictEqual } from "node:assert";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chittiChrome } from "../logins/chittiChrome.ts";
import { followTextFocus } from "./textFocus.ts";

const FRAME = "<style>*{margin:0}</style><input style='width:200px;height:40px'><p>blank</p>";
const page = (port: string) => `<style>*{margin:0}body>*{position:absolute;width:200px;height:40px;border:0}</style>
  <input style="top:0"><textarea style="top:50px"></textarea><div contenteditable style="top:100px">Edit</div>
  <button style="top:150px">Button</button><input readonly style="top:200px"><input type=checkbox style="top:250px">
  <p style="top:300px">Words</p><pay-card style="top:350px"></pay-card>
  <button style="top:400px" onclick="setTimeout(() => document.querySelector('input').focus(), 200)">Search</button>
  <iframe src="http://localhost:${port}/frame" style="top:450px"></iframe><iframe src="/frame" style="top:500px"></iframe>
  <script>document.querySelector("pay-card").attachShadow({ mode: "closed" }).innerHTML = "<input style='width:200px;height:40px'>"</script>`;
const site = Bun.serve({
  port: 0,
  fetch(request) {
    const { pathname, port } = new URL(request.url);
    return new Response(`<!doctype html>${pathname === "/frame" ? FRAME : page(port)}`, {
      headers: { "content-type": "text/html" },
    });
  },
});
const CASES: [what: string, y: number, opens: boolean][] = [
  ["a field", 20, true],
  ["a button", 170, false],
  ["a large field", 70, true],
  ["plain words", 310, false],
  ["editable text", 120, true],
  ["a read-only field", 220, false],
  ["a closed component's field", 370, true],
  ["a checkbox", 270, false],
  ["a button that moves to a field later", 420, true],
  ["another site's frame", 470, true],
  ["the same field again", 470, true],
  ["a frame from the same site", 520, true],
  ["plain words after a frame", 310, false],
];

const home = await mkdtemp(join(tmpdir(), "chitti-text-focus-"));
const chrome = chittiChrome({ profileDir: home, headless: true });
try {
  const cdp = await chrome.connect(await chrome.open(`http://127.0.0.1:${site.port}/`));
  let open: boolean | undefined;
  await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await followTextFocus(cdp, (inText) => {
    open = inText;
  });
  const tapAll = async (when: string) => {
    await Bun.sleep(500);
    for (const [what, y, opens] of CASES) {
      open = undefined;
      for (const type of ["mousePressed", "mouseReleased"])
        await cdp.send("Input.dispatchMouseEvent", { type, x: 60, y, button: "left", clickCount: 1 });
      await Bun.sleep(400);
      deepStrictEqual(open, opens, `${when}, tapping ${what}`);
    }
    console.log(`ok ${when}, the keyboard follows ${CASES.length} taps on fields, frames, buttons and words`);
  };
  await tapAll("on the open page");
  await cdp.send("Page.reload");
  await tapAll("after a reload");
  cdp.close();
} finally {
  await chrome.quit();
  await rm(home, { recursive: true, force: true });
  site.stop(true);
}
