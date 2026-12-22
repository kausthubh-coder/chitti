import { chromium, type Page } from "playwright-core";

export type Spot = { x: number; y: number };
type Step = { spot: () => Promise<Spot>; type?: string; done: () => Promise<boolean> };

async function until(what: string, ready: () => Promise<boolean>) {
  for (const end = Date.now() + 15_000; Date.now() < end; await Bun.sleep(100)) if (await ready()) return;
  throw new Error(`In the web viewer: ${what} never happened.`);
}

export async function takeOverInViewer(opts: {
  base: string;
  botId: string;
  phone: boolean;
  taken: () => boolean;
  steps: Step[];
  shot: string;
}) {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const started = Date.now();
  try {
    const page: Page = await browser.newPage(
      opts.phone
        ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
        : { viewport: { width: 1440, height: 900 } },
    );
    page.setDefaultTimeout(15_000);
    await page.goto(`${opts.base}/b/${opts.botId}`);
    await page.getByRole("button", { name: "Take over", exact: true }).last().click();
    await page.locator(".viewer").waitFor();
    if (!opts.taken()) {
      const inViewer = page.locator(".viewer").getByRole("button", { name: "Take over", exact: true });
      await until("taking over", async () => {
        if (opts.taken()) return true;
        if (await inViewer.isVisible()) await inViewer.click();
        return opts.taken();
      });
    }
    await page.locator(".viewer.driving").waitFor();
    const image = page.locator(".vpage img");
    await image.waitFor();
    for (const [index, step] of opts.steps.entries()) {
      await page.waitForTimeout(700);
      const spot = await step.spot();
      const box = (await image.boundingBox())!;
      const [x, y] = [box.x + spot.x * box.width, box.y + spot.y * box.height];
      await (opts.phone ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
      if (step.type) {
        await page.waitForTimeout(400);
        const keyboard = page.getByRole("button", { name: "Keyboard", exact: true });
        if (opts.phone && (await keyboard.isVisible())) await keyboard.tap();
        await page.keyboard.type(step.type, { delay: 60 });
      }
      await page.screenshot({ path: `${opts.shot}-${index + 1}.png` });
      await until(`step ${index + 1}`, step.done);
    }
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${opts.shot}-end.png` });
    await page
      .locator(".viewer")
      .getByRole("button", { name: /^(Hand back|I'm done, give it back|Give back)/ })
      .click();
    await until("handing back", async () => !opts.taken());
    return Date.now() - started;
  } finally {
    await browser.close();
  }
}
