import { chromium } from "playwright-core";

const [base = "http://127.0.0.1:5022", out = ".verify"] = process.argv.slice(2);
const failures = [];
const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures.push(what);
};
const browser = await chromium.launch({ channel: "chrome", headless: true });

const instrument = () => {
  window.__gl = { made: 0, lost: 0, draws: 0, contexts: [] };
  for (const proto of [HTMLCanvasElement.prototype, globalThis.OffscreenCanvas?.prototype].filter(Boolean)) {
    const get = proto.getContext;
    proto.getContext = function (type, ...rest) {
      const context = get.call(this, type, ...rest);
      if (context && String(type).startsWith("webgl") && !window.__gl.contexts.includes(context)) {
        window.__gl.made++;
        window.__gl.contexts.push(context);
        this.addEventListener?.("webglcontextlost", () => window.__gl.lost++);
      }
      return context;
    };
  }
  for (const name of ["drawArrays", "drawElements", "drawArraysInstanced", "drawElementsInstanced"]) {
    const draw = WebGL2RenderingContext.prototype[name];
    WebGL2RenderingContext.prototype[name] = function (...args) {
      window.__gl.draws++;
      return draw.apply(this, args);
    };
  }
  const add = EventTarget.prototype.addEventListener;
  const remove = EventTarget.prototype.removeEventListener;
  window.__listeners = new Map();
  const key = (target, type, capture) => `${target === window ? "window" : "document"}:${type}:${capture}`;
  const captureOf = (o) => (typeof o === "boolean" ? o : !!o?.capture);
  EventTarget.prototype.addEventListener = function (type, fn, options) {
    if (this === window || this === document) {
      const k = key(this, type, captureOf(options));
      const set = window.__listeners.get(k) ?? new Set();
      set.add(fn);
      window.__listeners.set(k, set);
    }
    return add.call(this, type, fn, options);
  };
  EventTarget.prototype.removeEventListener = function (type, fn, options) {
    if (this === window || this === document) window.__listeners.get(key(this, type, captureOf(options)))?.delete(fn);
    return remove.call(this, type, fn, options);
  };
};
const census = (page) =>
  page.evaluate(() => ({
    canvases: document.querySelectorAll("canvas.bubli-canvas").length,
    bubbles: document.querySelectorAll('[data-bubli-state="bubble"]').length,
    stuck: [...document.querySelectorAll(".btn, .fab, .bubli-glass, [role=switch], [role=radio]")]
      .map((el) => el.getAttribute("style") ?? "")
      .filter((s) => /transform|translate|scale|clip-path/.test(s)).length,
    listeners: [...window.__listeners.values()].reduce((sum, set) => sum + set.size, 0),
    glAlive: window.__gl.made - window.__gl.lost,
  }));
const glassSwitch = (page) => page.getByRole("switch", { name: /Bubble glass/ });

{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(instrument);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${base}/settings`);
  await glassSwitch(page).waitFor();
  await page.waitForTimeout(400);
  const before = await census(page);
  check(before.bubbles === 0, `solid starts with no bubble states (${JSON.stringify(before)})`);
  check((await page.evaluate(() => document.documentElement.dataset.surfaces)) === "solid", "solid is the default");

  let settledListeners = null;
  for (let round = 1; round <= 3; round++) {
    await glassSwitch(page).click();
    await page.waitForFunction(() => document.querySelectorAll('[data-bubli-state="bubble"]').length > 0);
    const on = await census(page);
    check(on.canvases > 0, `round ${round}: Bubble on draws (${on.canvases} canvases, ${on.glAlive} contexts)`);
    await glassSwitch(page).click();
    await page.mouse.move(5, 5);
    await page.waitForTimeout(800);
    const off = await census(page);
    check(
      off.canvases === before.canvases,
      `round ${round}: off is back to ${before.canvases} canvases (${off.canvases})`,
    );
    check(off.bubbles === 0, `round ${round}: off leaves 0 bubble states (${off.bubbles})`);
    check(off.stuck === before.stuck, `round ${round}: off is back to ${before.stuck} styled thumbs (${off.stuck})`);
    check(off.glAlive <= 1, `round ${round}: off keeps at most one idle context (${off.glAlive})`);
    settledListeners ??= off.listeners;
    check(
      off.listeners === settledListeners,
      `round ${round}: listeners don't grow (${settledListeners}, now ${off.listeners})`,
    );
  }
  const idle = await page.evaluate(() => window.__gl.draws);
  await page.waitForTimeout(1500);
  check((await page.evaluate(() => window.__gl.draws)) === idle, "off draws nothing");
  check(errors.length === 0, `no page errors (${errors.join("; ")})`);
  await ctx.close();
}

{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(instrument);
  await ctx.addInitScript(() => localStorage.setItem("chitti-glass", "bubble"));
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  for (const path of ["/settings", "/connections", "/memory", "/b/errands", "/b/school"]) {
    await page.goto(`${base}${path}`);
    await page.waitForFunction(() => document.querySelectorAll('[data-bubli-state="bubble"]').length > 2);
    await page.mouse.move(2, 2);
    await page.waitForTimeout(2500);
    const start = await page.evaluate(() => window.__gl.draws);
    await page.waitForTimeout(2000);
    const end = await page.evaluate(() => window.__gl.draws);
    check(end === start, `${path}: 0 draws in 2 s at rest (${end - start})`);
  }
  const rest = await page.evaluate(() => window.__gl.draws);
  await page.locator(".comp .bubli-glass").first().hover();
  await page.waitForTimeout(250);
  const hover = await page.evaluate(() => window.__gl.draws);
  check(hover > rest, `hover draws (${hover - rest})`);
  await page.mouse.move(2, 2);
  await page.waitForTimeout(3000);
  const settled = await page.evaluate(() => window.__gl.draws);
  await page.waitForTimeout(1000);
  check((await page.evaluate(() => window.__gl.draws)) === settled, "draws stop after the hover ends");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${out}/bubble-menu-open.png` });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);

  await page.evaluate(() => {
    for (const context of window.__gl.contexts) context.getExtension("WEBGL_lose_context")?.loseContext();
  });
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${out}/bubble-lost-context.png` });
  await page.locator(".comp textarea").first().fill("still works");
  check(errors.length === 0, `a lost context causes no page errors (${errors.join("; ")})`);
  await ctx.close();
}

{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(() => {
    localStorage.setItem("chitti-glass", "bubble");
    for (const proto of [HTMLCanvasElement.prototype, globalThis.OffscreenCanvas?.prototype].filter(Boolean)) {
      const get = proto.getContext;
      proto.getContext = function (type, ...rest) {
        return String(type).startsWith("webgl") ? null : get.call(this, type, ...rest);
      };
    }
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${base}/settings`);
  await glassSwitch(page).waitFor();
  await page.waitForTimeout(800);
  check((await page.locator('[data-bubli-state="bubble"]').count()) === 0, "no WebGL: nothing claims to be a bubble");
  await glassSwitch(page).click();
  await glassSwitch(page).click();
  await page.screenshot({ path: `${out}/bubble-no-webgl-settings.png` });
  await page.goto(`${base}/b/school`);
  await page.waitForSelector(".comp");
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${out}/bubble-no-webgl-chat.png` });
  check(errors.length === 0, `no WebGL: no page errors (${errors.join("; ")})`);
  await ctx.close();
}

await browser.close();
console.log(failures.length ? `\n${failures.length} FAILED` : "\nall passed");
process.exit(failures.length ? 1 : 0);
