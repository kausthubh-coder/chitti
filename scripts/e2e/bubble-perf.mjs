import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { chromium } from "playwright-core";

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, "").split("=")));
const base = args.base ?? "http://127.0.0.1:5022";
const rounds = Number(args.rounds ?? 5);
const seconds = Number(args.seconds ?? 5);
const baseDist = args.baseDist;
const chat = args.chat ?? "/b/school";
const longChat = args.longChat ?? "/b/errands";
const SIDES = [
  ...(baseDist ? [{ name: "main-off", glass: null, dist: baseDist }] : []),
  { name: "off", glass: null },
  { name: "bubble", glass: "bubble" },
];
const TYPES = {
  ".js": "text/javascript",
  ".css": "text/css",
  ".html": "text/html",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
};

const pointerSweep = async (page, targets, ms) => {
  const start = Date.now();
  let i = 0;
  while (Date.now() - start < ms) {
    const t = targets[i++ % targets.length];
    await page.mouse.move(t.x, t.y, { steps: 12 });
    await page.waitForTimeout(90);
  }
};
const centers = (page, selector) =>
  page.evaluate(
    (s) =>
      [...document.querySelectorAll(s)]
        .map((el) => el.getBoundingClientRect())
        .filter((r) => r.width > 0 && r.top >= 0 && r.bottom <= innerHeight)
        .map((r) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 })),
    selector,
  );

const SCENARIOS = [
  { name: "rest", path: chat, run: (page) => page.waitForTimeout(seconds * 1000) },
  {
    name: "hover",
    path: chat,
    prepare: async (page) => {
      await page.mouse.move(800, 420);
      await page.waitForTimeout(400);
    },
    run: async (page) => pointerSweep(page, await centers(page, ".fab, .namepill, .comp .bubli-glass"), seconds * 1000),
  },
  {
    name: "press",
    path: chat,
    run: async (page) => {
      const [t] = await centers(page, ".comp .fab");
      await page.mouse.move(t.x, t.y);
      const start = Date.now();
      while (Date.now() - start < seconds * 1000) {
        await page.mouse.down();
        await page.waitForTimeout(160);
        await page.mouse.up();
        await page.waitForTimeout(340);
      }
    },
  },
  {
    name: "drag",
    path: "/settings",
    prepare: async (page) => {
      await page.evaluate(() =>
        document.querySelector("[role=radio], .glassseg button").scrollIntoView({ block: "center" }),
      );
      await page.waitForTimeout(400);
    },
    run: async (page) => {
      const [t] = await centers(page, "[role=radio], .glassseg button");
      await page.mouse.move(t.x, t.y);
      await page.mouse.down();
      const start = Date.now();
      let dir = 1;
      while (Date.now() - start < seconds * 1000) {
        await page.mouse.move(t.x + dir * 24, t.y, { steps: 12 });
        dir = -dir;
      }
      await page.mouse.up();
    },
  },
  {
    name: "throttled-hover-press",
    path: chat,
    throttle: 4,
    frames: true,
    run: async (page) => {
      const targets = await centers(page, ".fab, .namepill");
      await pointerSweep(page, targets, (seconds * 1000) / 2);
      const [t] = await centers(page, ".comp .fab");
      await page.mouse.move(t.x, t.y);
      for (let i = 0; i < 4; i++) {
        await page.mouse.down();
        await page.waitForTimeout(160);
        await page.mouse.up();
        await page.waitForTimeout(340);
      }
    },
  },
  { name: "longchat-rest", path: longChat, run: (page) => page.waitForTimeout(seconds * 1000) },
  {
    name: "longchat-scroll",
    path: longChat,
    frames: true,
    run: async (page) => {
      await page.mouse.move(800, 420);
      const start = Date.now();
      let dir = -1;
      while (Date.now() - start < seconds * 1000) {
        for (let i = 0; i < 20; i++) {
          await page.mouse.wheel(0, dir * 120);
          await page.waitForTimeout(16);
        }
        dir = -dir;
      }
    },
  },
];

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

function busy(trace) {
  const events = JSON.parse(trace).traceEvents;
  const names = new Map();
  for (const e of events) if (e.ph === "M" && e.name === "thread_name") names.set(`${e.pid}:${e.tid}`, e.args.name);
  const processes = new Map();
  for (const e of events) if (e.ph === "M" && e.name === "process_name") processes.set(e.pid, e.args.name);
  const sums = { main: 0, compositor: 0, gpu: 0 };
  const open = new Map();
  for (const e of events.filter((x) => x.ph === "X" && x.cat?.includes("toplevel")).sort((a, b) => a.ts - b.ts)) {
    const thread = names.get(`${e.pid}:${e.tid}`);
    const proc = processes.get(e.pid) ?? "";
    const bucket =
      thread === "CrRendererMain"
        ? "main"
        : thread === "Compositor"
          ? "compositor"
          : /GPU/i.test(proc) && (thread === "CrGpuMain" || thread === "VizCompositorThread")
            ? "gpu"
            : null;
    if (!bucket) continue;
    const key = `${e.pid}:${e.tid}`;
    if ((open.get(key) ?? 0) > e.ts) continue;
    open.set(key, e.ts + (e.dur ?? 0));
    sums[bucket] += (e.dur ?? 0) / 1000;
  }
  return sums;
}

const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: [
    "--enable-gpu-rasterization",
    "--ignore-gpu-blocklist",
    "--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests",
  ],
});
const results = [];
let renderer = "";
for (let round = 0; round < rounds; round++) {
  const order = round % 2 ? [...SIDES].reverse() : SIDES;
  for (const scenario of SCENARIOS)
    for (const side of order) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
      await ctx.addInitScript((glass) => {
        localStorage.setItem("chitti-theme", "dark");
        if (glass) localStorage.setItem("chitti-glass", glass);
        window.__draws = 0;
        for (const name of ["drawArrays", "drawElements", "drawArraysInstanced", "drawElementsInstanced"]) {
          const draw = WebGL2RenderingContext.prototype[name];
          WebGL2RenderingContext.prototype[name] = function (...a) {
            window.__draws++;
            return draw.apply(this, a);
          };
        }
      }, side.glass);
      if (side.dist)
        await ctx.route(`${base}/**`, async (route) => {
          const url = new URL(route.request().url());
          if (url.pathname.startsWith("/api") || url.pathname.startsWith("/ws")) return route.fallback();
          const file = join(side.dist, url.pathname);
          const path = url.pathname !== "/" && existsSync(file) ? file : join(side.dist, "index.html");
          return route.fulfill({
            body: readFileSync(path),
            contentType: TYPES[extname(path)] ?? "application/octet-stream",
          });
        });
      const page = await ctx.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.goto(base + scenario.path);
      await page.waitForSelector(scenario.path === "/settings" ? "[role=radio], .glassseg button" : ".comp");
      await page.waitForTimeout(1500);
      await scenario.prepare?.(page);
      if (!renderer && side.glass)
        renderer = await page.evaluate(() => {
          const gl = document.createElement("canvas").getContext("webgl2");
          return (
            gl?.getParameter(gl.getExtension("WEBGL_debug_renderer_info")?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER) ??
            "none"
          );
        });
      const cdp = await ctx.newCDPSession(page);
      await cdp.send("Performance.enable");
      if (scenario.throttle) await cdp.send("Emulation.setCPUThrottlingRate", { rate: scenario.throttle });
      await page.evaluate((countFrames) => {
        window.__frames = [];
        let last = performance.now();
        const tick = (now) => {
          window.__frames.push(now - last);
          last = now;
          window.__raf = requestAnimationFrame(tick);
        };
        if (countFrames) window.__raf = requestAnimationFrame(tick);
        window.__drawsAt = window.__draws;
      }, !!scenario.frames);
      await browser.startTracing(page, { categories: ["toplevel"] });
      const t0 = Date.now();
      await scenario.run(page);
      const elapsed = (Date.now() - t0) / 1000;
      const trace = (await browser.stopTracing()).toString();
      const page2 = await page.evaluate(() => {
        cancelAnimationFrame(window.__raf);
        return { frames: window.__frames, draws: window.__draws - window.__drawsAt };
      });
      if (scenario.throttle) await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
      const sums = busy(trace);
      const frames = page2.frames;
      results.push({
        round,
        side: side.name,
        scenario: scenario.name,
        elapsed,
        drawsPerSec: page2.draws / elapsed,
        mainMsPerSec: sums.main / elapsed,
        gpuMsPerSec: sums.gpu / elapsed,
        compositorMsPerSec: sums.compositor / elapsed,
        fps: frames.length / elapsed,
        longFrames: frames.filter((f) => f > 34).length,
        p95Frame: [...frames].sort((a, b) => a - b)[Math.floor(frames.length * 0.95)] ?? 0,
        errors: errors.length,
      });
      await ctx.close();
      process.stderr.write(".");
    }
}
await browser.close();
const out = args.out ?? ".verify/bubble-perf.json";
writeFileSync(out, JSON.stringify({ renderer, results }, null, 1));
console.log(
  `\nrenderer: ${renderer}; ${rounds} rounds, ${seconds}s each, errors ${results.reduce((a, r) => a + r.errors, 0)}`,
);
const METRICS = ["drawsPerSec", "mainMsPerSec", "gpuMsPerSec", "compositorMsPerSec", "fps", "longFrames", "p95Frame"];
for (const scenario of SCENARIOS) {
  console.log(`\n${scenario.name}`);
  for (const side of SIDES) {
    const rows = results.filter((r) => r.scenario === scenario.name && r.side === side.name);
    const cells = METRICS.map((m) => {
      const xs = rows.map((r) => r[m]);
      return `${m} ${median(xs).toFixed(1)} [${Math.min(...xs).toFixed(1)}-${Math.max(...xs).toFixed(1)}]`;
    });
    console.log(`  ${side.name.padEnd(9)} ${cells.join("  ")}`);
  }
}
