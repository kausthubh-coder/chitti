import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const base = process.argv[2] ?? "http://127.0.0.1:5465";
assert.equal(new URL(base).hostname, "127.0.0.1");
assert.notEqual(new URL(base).port, "4870");
const viewer = await chromium.launch({ channel: "chrome", headless: true });
const page = await viewer.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
page.setDefaultTimeout(8000);
const version = await (await page.request.get(`${base}/api/browsers/school/cdp/json/version`)).json();
const chrome = await chromium.connectOverCDP(version.webSocketDebuggerUrl);
const site = await chrome.contexts()[0].newPage();
try {
  const saved = await (
    await page.request.post(`${base}/api/bots/school/files?name=control.html`, {
      headers: { "x-chitti": "1" },
      data: `<!doctype html><title>Control test</title><style>
    body{margin:0;height:2600px;font:32px system-ui;background:linear-gradient(red 0 900px,#e4effe 900px)}
    main{position:absolute;top:1120px;width:100%;text-align:center}
    input,button{font:inherit;padding:14px}button:hover{background:lightblue}
    </style><main><h1>Application</h1><input aria-label="Title" value="First"><button onmouseenter="document.title='Hover'" onclick="this.textContent='Saved'">Save</button></main>`,
    })
  ).json();
  await site.goto(`${base}/api/bots/school/page/${saved.path}`);
  await site.evaluate(() => scrollTo(0, 1000));
  await page.addInitScript(() => {
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (message) {
      if (this.url.includes("/browser/") && JSON.parse(message).type === "frame.received") window.browserSocket = this;
      return send.call(this, message);
    };
  });
  const returns = [];
  const sockets = [];
  let first;
  page.on("websocket", (ws) => {
    if (new URL(ws.url()).pathname === "/ws")
      ws.on("framesent", ({ payload }) => {
        const { command } = JSON.parse(payload);
        if (command?.type === "screen.give") returns.push(command);
      });
    if (!ws.url().includes("/browser/")) return;
    sockets.push(ws);
    ws.on("framereceived", ({ payload }) => {
      if (first) return;
      const message = JSON.parse(payload);
      if (message.type === "frame") first = message.data;
    });
  });
  await page.goto(`${base}/screen/school`);
  const image = page.locator(".vpage img");
  await image.waitFor();
  assert.ok(first);
  const [red, green, blue] = await page.evaluate(async (data) => {
    const shot = new Image();
    shot.src = `data:image/jpeg;base64,${data}`;
    await shot.decode();
    const ctx = document.createElement("canvas").getContext("2d");
    ctx.drawImage(shot, 0, 0);
    return [...ctx.getImageData(10, 10, 1, 1).data];
  }, first);
  assert.ok(red < 240 && green > 225 && blue > 245, "first frame must show the scrolled blue section");
  await page.getByRole("button", { name: "Take over", exact: true }).click();
  await page.locator(".viewer.driving").waitFor();
  assert.equal(await page.locator(".vpage.zoomed").count(), 0, "with no known control it opens on the whole page");
  await page.getByRole("button", { name: "Zoom in", exact: true }).click();
  await page.locator(".vpage.zoomed").waitFor();
  const at = async (selector) => {
    const point = await site.locator(selector).evaluate((el) => {
      const r = el.getBoundingClientRect();
      return [(r.x + r.width / 2) / innerWidth, (r.y + r.height / 2) / innerHeight];
    });
    const r = await image.boundingBox();
    return [r.x + point[0] * r.width, r.y + point[1] * r.height];
  };
  await page.mouse.move(...(await at("button")));
  await site.waitForFunction(() => document.title === "Hover", null, { timeout: 4000 });
  await page.mouse.click(...(await at("input")));
  await site.waitForFunction(() => document.activeElement.tagName === "INPUT", null, { timeout: 4000 });
  await page.keyboard.press("Control+a");
  await page.keyboard.type("Second");
  await site.waitForFunction(() => document.querySelector("input").value === "Second", null, { timeout: 4000 });
  await page.touchscreen.tap(...(await at("button")));
  await site.getByText("Saved", { exact: true }).waitFor({ timeout: 4000 });
  const keyboard = (open) =>
    page.waitForFunction((want) => (document.activeElement.className === "keytrap") === want, open, { timeout: 4000 });
  await keyboard(false);
  await page.touchscreen.tap(...(await at("input")));
  await keyboard(true);
  await page.keyboard.type("!");
  await site.waitForFunction(() => document.querySelector("input").value.includes("!"), null, { timeout: 4000 });
  await page.touchscreen.tap(...(await at("h1")));
  await keyboard(false);
  assert.equal(await page.getByRole("button", { name: "Keyboard" }).count(), 0);
  console.log("ok on a phone, tapping a text field opens the keyboard and tapping elsewhere closes it");
  const touch = await page.context().newCDPSession(page);
  const [x, y] = await at("input");
  await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  for (let n = 1; n <= 6; n++)
    await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + n, y: y - n * 12 }] });
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await site.waitForFunction(() => scrollY > 1070, null, { timeout: 4000 });
  assert.equal(sockets.length, 1);
  await page.getByRole("button", { name: "Hand back", exact: true }).click();
  await page.getByRole("button", { name: "Take over", exact: true }).waitFor();
  assert.equal(sockets.length, 1);
  console.log("ok one stream through Take over, zoom, hover, select all, typing, tap, swipe and Hand back");
  await site.evaluate(() => {
    document.body.replaceChildren();
    scrollTo(0, 0);
    document.body.style.cssText = "height:100vh;background:blue;overflow:hidden";
  });
  const waitForColor = async (channel) => {
    await page.waitForFunction(
      (index) => {
        const img = document.querySelector(".vpage img");
        if (!img?.complete || !img.naturalWidth) return false;
        const ctx = document.createElement("canvas").getContext("2d");
        ctx.drawImage(img, 0, 0);
        const pixel = ctx.getImageData(10, 10, 1, 1).data;
        return pixel[index] > 240 && pixel[(index + 1) % 3] < 20 && pixel[(index + 2) % 3] < 20;
      },
      channel,
      { timeout: 2000 },
    );
  };
  await waitForColor(2);
  await page.waitForTimeout(300);
  await site.evaluate(async () => {
    for (const color of ["orange", "black", "lime", "purple", "red"]) {
      await new Promise(requestAnimationFrame);
      document.body.style.background = color;
    }
  });
  await waitForColor(0);
  console.log("ok the viewer shows the last color after a burst of changes on a page that stops painting");
  await site.evaluate(() => {
    document.body.style.cssText = "height:5000px;background:linear-gradient(blue 0 400px,lime 400px 1800px,red 1800px)";
    document.body.onclick = () => (document.title = "Reconnected");
  });
  await waitForColor(2);
  await page.getByRole("button", { name: "Show all of it", exact: true }).click();
  await page.getByRole("button", { name: "Take over", exact: true }).click();
  await page.locator(".viewer.driving").waitFor();
  const monitor = await viewer.newPage();
  await monitor.goto(`${base}/screen/school`);
  await monitor.locator(".vpage img").waitFor({ timeout: 4000 });
  assert.equal(await monitor.locator(".viewer.driving").count(), 0, "monitor stole control");
  const stage = page.locator(".vstage");
  await stage.hover();
  const scroll = async (count) => {
    for (let i = 0; i < count; i++) await page.mouse.wheel(0, 60);
  };
  await scroll(15);
  await waitForColor(1);
  await scroll(20);
  await site.waitForFunction(() => scrollY === 2100, null, { timeout: 4000 });
  await waitForColor(0);
  assert.equal(sockets.length, 1);
  await page.evaluate(() => {
    window.browserSocket.close();
    window.browserSocket = null;
  });
  await page.waitForFunction(() => window.browserSocket?.readyState === WebSocket.OPEN);
  await page.locator(".viewer.driving").waitFor();
  await waitForColor(0);
  await page.locator(".vpage").click();
  await site.waitForFunction(() => document.title === "Reconnected", null, { timeout: 4000 });
  assert.equal(sockets.length, 2);
  assert.ok(sockets[0].isClosed());
  await monitor.getByRole("button", { name: "Take over", exact: true }).click();
  await monitor.locator(".viewer.driving").waitFor({ timeout: 4000 });
  await page.getByRole("button", { name: "Take over", exact: true }).waitFor();
  await page.getByRole("button", { name: "Take over", exact: true }).click();
  await page.locator(".viewer.driving").waitFor();
  await monitor.getByRole("button", { name: "Take over", exact: true }).waitFor({ timeout: 4000 });
  await page.getByRole("button", { name: "Hand back", exact: true }).click();
  await page.getByRole("button", { name: "Take over", exact: true }).waitFor();
  await monitor.close();
  console.log("ok sustained wheel input, intermediate and final pixels, a second monitor and one reconnect");
  await page.getByRole("button", { name: "Take over", exact: true }).click();
  await page.getByRole("button", { name: "I'm stuck", exact: true }).click();
  await page.getByRole("button", { name: "Take over", exact: true }).waitFor();
  assert.deepEqual(
    returns.map((c) => c.outcome),
    [undefined, undefined, "stuck"],
  );
  assert.ok(returns.every((c) => c.botId === "school" && c.epoch > 0 && c.takeoverSeq > 0 && !c.cancel));
  assert.equal(new Set(returns.map((c) => c.takeoverSeq)).size, 3);
  assert.equal(sockets.length, 2);
  console.log("ok Hand back and I'm stuck include the current epoch and takeover number");
} finally {
  await site.close();
  await viewer.close();
  await chrome.close();
}
