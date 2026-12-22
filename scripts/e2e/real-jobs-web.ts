import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";

const SIZES = [
  { name: "desk", width: 1440, height: 900, phone: false },
  { name: "phone", width: 390, height: 844, phone: true },
];

export async function webShots(base: string, bots: string[], out: string) {
  mkdirSync(out, { recursive: true });
  const paths = ["/", ...bots.map((id) => `/b/${id}`), "/settings", "/routines", "/passwords", "/usage", "/approvals"];
  const files: string[] = [];
  const problems: string[] = [];
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    for (const theme of ["light", "dark"])
      for (const { name, width, height, phone } of SIZES) {
        const context = await browser.newContext({
          viewport: { width, height },
          isMobile: phone,
          hasTouch: phone,
          deviceScaleFactor: 2,
        });
        await context.addInitScript((value) => localStorage.setItem("chitti-theme", value), theme);
        const page = await context.newPage();
        let at = "";
        page.on("pageerror", (error) => problems.push(`${at}: ${error.message}`));
        page.on("console", (line) => {
          if (line.type() === "error" && !line.text().startsWith("Failed to load resource"))
            problems.push(`${at}: ${line.text().slice(0, 200)}`);
        });
        page.on("response", (response) => {
          if (response.status() >= 400)
            problems.push(`${at}: ${new URL(response.url()).pathname} answered ${response.status()}`);
        });
        for (const path of paths) {
          at = `${path} ${name} ${theme}`;
          await page.goto(base + path);
          await page.waitForTimeout(1200);
          const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
          if (wide > 0) problems.push(`${at}: ${wide}px wider than the screen`);
          if (!(await page.evaluate(() => document.body.innerText.trim()))) problems.push(`${at}: blank`);
          const file = join(out, `${name}-${theme}${path.replace(/\W+/g, "-").replace(/-$/, "") || "-home"}.png`);
          await page.screenshot({ path: file });
          files.push(file);
        }
        await context.close();
      }
  } finally {
    await browser.close();
  }
  return { files, problems: [...new Set(problems)] };
}
