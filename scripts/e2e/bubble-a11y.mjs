import { chromium } from "playwright-core";

const [base = "http://127.0.0.1:5022"] = process.argv.slice(2);
const failures = [];
const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures.push(what);
};
const browser = await chromium.launch({ channel: "chrome", headless: true });
const open = async (options, theme = "light", glass = "bubble") => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...options });
  await ctx.addInitScript(
    ([t, g]) => {
      localStorage.setItem("chitti-glass", g);
      localStorage.setItem("chitti-theme", t);
    },
    [theme, glass],
  );
  return { ctx, page: await ctx.newPage() };
};
const ringOf = (page) =>
  page.evaluate(() => {
    const style = getComputedStyle(document.activeElement);
    return style.outlineStyle !== "none" && Number.parseFloat(style.outlineWidth) > 0
      ? `outline ${style.outlineWidth}`
      : style.boxShadow !== "none"
        ? "box-shadow"
        : "";
  });

for (const glass of ["bubble", "solid"]) {
  const { ctx, page } = await open({}, "light", glass);
  await page.goto(`${base}/settings`);
  const toggle = page.getByRole("switch", { name: /Bubble glass/ });
  await toggle.waitFor();
  check(
    (await toggle.getAttribute("aria-checked")) === String(glass === "bubble"),
    `${glass}: the switch reads its state`,
  );
  if (glass === "solid") {
    const track = await toggle.evaluate((el) => getComputedStyle(el).backgroundColor);
    check(track !== "rgba(0, 0, 0, 0)", `solid: an off switch shows its track (${track})`);
  }
  await toggle.focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  check(Boolean(await ringOf(page)), `${glass}: the switch shows a focus ring (${await ringOf(page)})`);
  await page.keyboard.press("Space");
  check((await toggle.getAttribute("aria-checked")) !== String(glass === "bubble"), `${glass}: Space flips the switch`);
  await page.keyboard.press("Space");

  const hit = await toggle.boundingBox();
  await page.mouse.move(hit.x + hit.width / 2, hit.y + hit.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(120);
  const held = await toggle.boundingBox();
  check(
    Math.abs(held.x - hit.x) < 0.5 && Math.abs(held.width - hit.width) < 0.5,
    `${glass}: the switch's hit area doesn't move while held`,
  );
  await page.mouse.move(5, 5);
  await page.mouse.up();

  const group = page.getByRole("radiogroup", { name: "Theme" });
  check((await group.getByRole("radio").count()) === 3, `${glass}: Theme is a group of three radios`);
  await group.getByRole("radio", { checked: true }).focus();
  check(Boolean(await ringOf(page)), `${glass}: a segment shows a focus ring (${await ringOf(page)})`);
  await page.keyboard.press("ArrowRight");
  check(
    (await group.getByRole("radio", { name: "Dark" }).getAttribute("aria-checked")) === "true",
    `${glass}: ArrowRight moves the segment`,
  );
  await page.keyboard.press("ArrowLeft");

  await page.goto(`${base}/b/cto`);
  const pri = page.locator(".btn.pri").first();
  await pri.waitFor();
  await pri.focus();
  check(Boolean(await ringOf(page)), `${glass}: a button shows a focus ring (${await ringOf(page)})`);
  await page.getByRole("button", { name: "Add", exact: true }).focus();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(500);
  const item = page.locator(".mpanel").getByRole("button").first();
  check((await item.count()) > 0, `${glass}: Enter opens the plus menu`);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(700);
  check((await page.locator(".mpanel").count()) === 0, `${glass}: Escape closes the plus menu`);
  check(
    (await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))) === "Add",
    `${glass}: focus goes back to the plus button`,
  );
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.waitForTimeout(500);
  await page.mouse.click(700, 300);
  await page.waitForTimeout(700);
  check((await page.locator(".mpanel").count()) === 0, `${glass}: a click outside closes the plus menu`);
  await ctx.close();
}

{
  const { ctx, page } = await open({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await page.goto(`${base}/`);
  const nav = page.locator(".pdock");
  await nav.waitFor();
  for (const name of ["Bots", "Connections", "Memory", "Settings"]) {
    const box = await nav
      .getByRole("link", { name })
      .or(nav.getByRole("button", { name }))
      .or(nav.getByRole("tab", { name }))
      .first()
      .boundingBox();
    check(
      box.height >= 44 && box.width >= 44,
      `phone: ${name} tab is big enough (${Math.round(box.width)}x${Math.round(box.height)})`,
    );
  }
  const search = await nav.getByRole("button", { name: /Search/ }).boundingBox();
  check(search.height >= 44 && search.width >= 44, `phone: search is big enough (${search.width}x${search.height})`);
  await ctx.close();
}

{
  const { ctx, page } = await open({ reducedMotion: "reduce" });
  await page.goto(`${base}/b/cto`);
  const pri = page.locator(".btn.pri").first();
  await pri.waitFor();
  await page.waitForTimeout(500);
  const box = await pri.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(200);
  const held = await pri.boundingBox();
  await page.mouse.move(5, 5);
  await page.mouse.up();
  check(
    Math.abs(held.width - box.width) < 0.5,
    `reduced motion: a press doesn't scale (${box.width} to ${held.width})`,
  );
  await ctx.close();
}

for (const glass of ["bubble", "solid"]) {
  for (const theme of ["light", "dark"]) {
    const { ctx, page } = await open({ deviceScaleFactor: 2 }, theme, glass);
    const luminance = ([r, g, b]) => {
      const f = (v) => {
        const c = v / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const ratio = (a, b) => {
      const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };
    const measure = async (name, selector, need) => {
      const el = page.locator(selector).first();
      if (!(await el.count())) {
        check(false, `${glass} ${theme} ${name}: ${selector} is not on this page`);
        return;
      }
      const fg = await el.evaluate((node) => getComputedStyle(node).color);
      const parsed = await page.evaluate((c) => {
        const x = document.createElement("canvas").getContext("2d");
        x.fillStyle = c;
        x.fillRect(0, 0, 1, 1);
        return [...x.getImageData(0, 0, 1, 1).data].slice(0, 3);
      }, fg);
      await page.addStyleTag({
        content: `${selector}, ${selector} * { color: transparent !important; stroke: transparent !important; fill: transparent !important; }`,
      });
      await page.waitForTimeout(80);
      const shot = await el.screenshot();
      const bg = await page.evaluate(async (b64) => {
        const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
        const c = new OffscreenCanvas(bitmap.width, bitmap.height);
        const x = c.getContext("2d");
        x.drawImage(bitmap, 0, 0);
        return [...x.getImageData(Math.floor(bitmap.width / 2), Math.floor(bitmap.height / 2), 1, 1).data].slice(0, 3);
      }, shot.toString("base64"));
      const value = ratio(parsed, bg);
      check(value >= need, `${glass} ${theme} ${name}: contrast ${value.toFixed(1)}:1 (need ${need})`);
    };
    await page.goto(`${base}/b/cto`);
    await page.locator(".btn.pri").first().waitFor();
    await page.waitForTimeout(600);
    await measure("name pill text", ".namepill .names", 4.5);
    await measure("primary button", ".btn.pri", 4.5);
    await measure("secondary button", ".btn:not(.pri, .ico, .ghost)", 4.5);
    await ctx.close();
  }
}

await browser.close();
console.log(failures.length ? `\n${failures.length} FAILED` : "\nall passed");
process.exit(failures.length ? 1 : 0);
