import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { root } from "./checkout.mjs";

const base = process.argv[2] ?? "http://127.0.0.1:5465";
const out = join(root, ".verify", "compare");
mkdirSync(out, { recursive: true });
const lab = pathToFileURL(join(root, "docs", "design", "lab.html")).href;

const SCREENS = [
  { key: "blocked", path: "/b/school" },
  {
    key: "conn",
    path: "/connections",
    act: async (p) =>
      p
        .getByRole("button", { name: /^Gmail/ })
        .first()
        .click(),
  },
  { key: "memory", path: "/memory" },
  { key: "usage", path: "/usage" },
  {
    key: "new",
    path: "/b/school",
    phonePath: "/",
    act: async (p) => p.getByRole("button", { name: "New bot" }).first().click(),
  },
  {
    key: "palette",
    path: "/b/school",
    phonePath: "/",
    act: async (p) =>
      p.viewportSize().width < 700 ? p.getByRole("button", { name: "Search" }).click() : p.keyboard.press("Control+k"),
  },
  {
    key: "take",
    path: "/b/school",
    act: async (p) => p.getByRole("button", { name: "Take over", exact: true }).click(),
    wait: 5000,
  },
];

const browser = await chromium.launch({ channel: "chrome" });
for (const device of ["desktop", "phone"]) {
  const vp = device === "phone" ? { width: 390, height: 844 } : { width: 1280, height: 800 };
  const labPage = await browser.newPage({ viewport: { width: 1400, height: 1000 }, deviceScaleFactor: 2 });
  await labPage.goto(lab);
  await labPage.click(`[data-ctl="device"] [data-v="${device}"]`);
  await labPage.click('[data-ctl="theme"] [data-v="light"]');
  const app = await browser.newPage({
    viewport: vp,
    deviceScaleFactor: 2,
    isMobile: device === "phone",
    hasTouch: device === "phone",
  });
  for (const s of SCREENS) {
    await labPage.click(`[data-ctl="screen"] [data-v="${s.key}"]`);
    await labPage.waitForTimeout(300);
    await labPage.locator("#cx-frame").screenshot({ path: join(out, `${device}-${s.key}-lab.png`) });
    await app.goto(base + (device === "phone" && s.phonePath ? s.phonePath : s.path));
    await app.waitForTimeout(1200);
    if (s.act) await s.act(app).catch(() => {});
    await app.waitForTimeout(s.wait ?? 600);
    await app.screenshot({ path: join(out, `${device}-${s.key}-app.png`) });
    if (s.key === "take")
      await app
        .getByRole("button", { name: "Cancel" })
        .or(app.getByRole("button", { name: "Cancel", exact: true }))
        .first()
        .click()
        .catch(() => {});
    console.log(`${device} ${s.key}`);
  }
  await labPage.close();
  await app.close();
}
await browser.close();
