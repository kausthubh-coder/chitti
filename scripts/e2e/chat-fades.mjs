import { chromium, firefox } from "playwright-core";
import { PNG } from "pngjs";

const [base = "http://127.0.0.1:5022", bot = "inbox"] = process.argv.slice(2);
const CONTENT = ".cx .chathead>*,.cx.phone .ptop.float>*,.cx .comp>*,.cx .chat>*{visibility:hidden!important}";
const NO_FADES = `${CONTENT}.cx .chathead,.cx .chathead::before,.cx.phone .ptop.float::before,.cx .comp::before{background:none!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important}`;
const SIZES = [
  { name: "desk", width: 2000, height: 945 },
  { name: "phone", width: 390, height: 844 },
];
const MAX_DIFF = 3;
const MAX_HUE_SHIFT = 15;

const linear = (c) => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const hueOf = (r, g, b) => {
  const [lr, lg, lb] = [r, g, b].map(linear);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808768376 * s;
  return ((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360;
};
const hueGap = (x, y) => Math.abs(((x - y + 540) % 360) - 180);

let failed = false;
for (const [browserName, type] of [
  ["firefox", firefox],
  ["chrome", chromium],
])
  for (const theme of ["dark", "light"])
    for (const size of SIZES) {
      const browser = await type.launch(browserName === "chrome" ? { channel: "chrome" } : {});
      const ctx = await browser.newContext({ viewport: { width: size.width, height: size.height } });
      await ctx.addInitScript((t) => {
        localStorage.setItem("chitti-theme", t);
        localStorage.setItem("chitti-glass", "bubble");
      }, theme);
      const page = await ctx.newPage();
      await page.goto(`${base}/b/${bot}`);
      await page.waitForSelector(".comp");
      await page.waitForTimeout(800);
      const capture = async (css) => {
        const style = await page.addStyleTag({ content: css });
        await page.waitForTimeout(150);
        const png = PNG.sync.read(await page.screenshot());
        await style.evaluate((e) => e.remove());
        return png;
      };
      const withFades = await capture(CONTENT);
      const ground = await capture(NO_FADES);
      const col = await page.evaluate(() => {
        const r = document.querySelector(".cx [class*=bot-]:is(.col, .pscreen)").getBoundingClientRect();
        const list = document.querySelector(".cx .scroll").getBoundingClientRect();
        const comp = document.querySelector(".cx .comp").getBoundingClientRect();
        const botHue = Number(
          getComputedStyle(document.querySelector(".cx [class*=bot-]"))
            .getPropertyValue("--bot")
            .trim()
            .match(/oklch\([^ ]+ [^ ]+ ([\d.]+)/)[1],
        );
        return { left: r.left, width: r.width, top: r.top, botHue, underComposer: list.bottom >= comp.bottom - 1 };
      });
      const glowAt = (Math.round(col.top + 4) * ground.width + Math.round(col.left + col.width / 2)) * 4;
      const glowHue = hueOf(ground.data[glowAt], ground.data[glowAt + 1], ground.data[glowAt + 2]);
      const hueShift = Math.round(hueGap(glowHue, col.botHue));
      let worst = { diff: 0 };
      for (const at of [0.05, 0.25, 0.5, 0.75, 0.95]) {
        const x = Math.round(col.left + col.width * at);
        for (let y = 0; y < size.height; y++) {
          const i = (y * withFades.width + x) * 4;
          const diff = Math.max(...[0, 1, 2].map((c) => Math.abs(withFades.data[i + c] - ground.data[i + c])));
          if (diff > worst.diff) worst = { diff, x, y };
        }
      }
      await page.locator(".comp textarea").fill(Array.from({ length: 6 }, (_, i) => `Line ${i + 1}`).join("\n"));
      await page.waitForTimeout(300);
      const tall = await page.evaluate(() => {
        const list = document.querySelector(".cx .scroll");
        list.scrollTop = list.scrollHeight;
        const last = [...document.querySelectorAll(".cx .chat > *")].at(-1).getBoundingClientRect();
        const field = document.querySelector(".cx .comp .field").getBoundingClientRect();
        return {
          lastBottom: Math.round(last.bottom),
          fieldTop: Math.round(field.top),
          field: Math.round(field.height),
        };
      });
      await page.locator(".comp textarea").fill("");
      const clear = tall.lastBottom <= tall.fieldTop;
      const ok = worst.diff <= MAX_DIFF && col.underComposer && clear && hueShift <= MAX_HUE_SHIFT;
      failed ||= !ok;
      console.log(
        `${ok ? "ok  " : "FAIL"} ${browserName} ${theme} ${size.name}: fades differ from the chat's glow by ${worst.diff}/255${worst.diff > MAX_DIFF ? ` at ${worst.x},${worst.y}` : ""}${col.underComposer ? "" : ", and the list stops above the composer"}${hueShift <= MAX_HUE_SHIFT ? "" : `, and the glow's hue is ${Math.round(glowHue)}° for a bot of hue ${col.botHue}°`}${clear ? "" : `, and a ${tall.field}px draft covers the latest message (bottom ${tall.lastBottom}, field top ${tall.fieldTop})`}`,
      );
      await browser.close();
    }

console.log(failed ? "\nfailed" : "\nall passed");
process.exit(failed ? 1 : 0);
