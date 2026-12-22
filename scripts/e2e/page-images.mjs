import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, firefox } from "playwright-core";
import { readEnv, root } from "../checkout.mjs";

const env = readEnv();
assert.equal(env.CHITTI_HOME, join(root, ".chitti-dev"));
assert.equal(env.CHITTI_HARNESS, "fake");
assert.notEqual(env.PORT, "4870");
assert.notEqual(env.PORT_WEB, "4870");
const base = `http://127.0.0.1:${env.PORT_WEB}`;
const useFirefox = process.argv[2] === "firefox";
const out = join(root, ".agents/reports/page-images", useFirefox ? "firefox" : "");
mkdirSync(out, { recursive: true });
const folder = `lessons/photos-${crypto.randomUUID().slice(0, 8)}`;
const route = `${base}/b/errands/page/${folder}`;
const caption = "Late summer. The water fell below the south trail.";
const upload = async (file, body) => {
  const name = `${folder}/${file}`;
  const saved = await fetch(`${base}/api/bots/errands/files?name=${encodeURIComponent(name)}`, {
    method: "POST",
    headers: { "x-chitti": "1" },
    body,
  });
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).path, name);
};
const browser = useFirefox ? await firefox.launch() : await chromium.launch({ channel: "chrome" });
const errors = [];
try {
  const canvas = await browser.newPage();
  const [spring, summer] = await canvas.evaluate(() =>
    [false, true].map((dry) => {
      const photo = document.createElement("canvas");
      photo.width = 2000;
      photo.height = 1200;
      const ctx = photo.getContext("2d");
      ctx.scale(2, 2);
      ctx.fillStyle = dry ? "#ffe7cf" : "#deeee9";
      ctx.fillRect(0, 0, 1000, 600);
      ctx.fillStyle = dry ? "#ef7a3d" : "#ffa95b";
      ctx.beginPath();
      ctx.arc(705, 167, 73, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = dry ? "#a66443" : "#376553";
      ctx.globalAlpha = 0.6;
      ctx.fill(new Path2D("M0 323L206 96L401 323L530 218L703 353L906 105L1000 260V600H0Z"));
      ctx.globalAlpha = 1;
      ctx.fill(new Path2D("M0 430L128 231L277 384L423 307L665 470L854 291L1000 397V600H0Z"));
      const water = dry ? 460 : 325;
      ctx.fillStyle = "#407e91";
      ctx.fillRect(0, water, 1000, 600 - water);
      ctx.fillStyle = "#f8edce";
      ctx.fillRect(0, water, 1000, 6);
      ctx.fillRect(590, water + 30, 130, 6);
      ctx.fillRect(555, water + 55, 210, 6);
      return photo.toDataURL();
    }),
  );
  await canvas.close();
  await upload("south bank.png", Buffer.from(summer.split(",")[1], "base64"));
  await upload(
    "notes.html",
    `<!doctype html><meta charset="utf-8"><style>
    body{max-width:660px;margin:32px auto;padding:0 22px;color:#283843;font:17px/1.6 system-ui}
    figure{margin:20px 0 70vh}img{display:block;width:100%;border-radius:10px}figcaption{margin-top:10px}
    </style><h1>Reservoir field notes</h1>
    <figure><img alt="Spring" src="${spring}"></figure>
    <figure><img alt="South bank" src="${summer}" title="South bank survey"><figcaption><b>Late summer.</b> The water fell below the south trail.</figcaption></figure>
    <img alt="Trail" src="south%20bank.png" title="The trail in August.">
    <img alt="Old chart" src="removed.png"><template><img src="copy.png"></template>`,
  );
  const notes = "Record the depth at the same marker on each visit.\n\n".repeat(28);
  await upload(
    "notes.md",
    `# Field notes\n\n![Spring](page:${folder}/south%20bank.png)\n\n${notes}![South bank](south%20bank.png "${caption}")\n\n${notes}\n\n\`![Code](removed.png)\``,
  );
  console.log("Fixtures", route);
  for (const width of [1440, 390])
    for (const theme of ["light", "dark"]) {
      const phone = width === 390;
      const page = await browser.newPage({
        viewport: { width, height: phone ? 844 : 900 },
        isMobile: phone && !useFirefox,
        hasTouch: phone,
      });
      page.setDefaultTimeout(8000);
      page.on("pageerror", (error) => errors.push(error.message));
      await page.route("**/*", (route) => {
        const url = new URL(route.request().url());
        if (url.origin === base && !url.pathname.endsWith("/foreign.png")) return route.continue();
        errors.push("Unexpected request outside the Page's local files");
        return route.abort();
      });
      await page.goto(`${base}/b/errands`);
      await page.evaluate((choice) => localStorage.setItem("chitti-theme", choice), theme);
      const shot = async (name) =>
        page.screenshot({ path: join(out, `${width}-${theme}-${name}.png`), animations: "disabled" });
      const button = (name) => page.getByRole("button", { name, exact: true });
      const viewer = page.getByRole("dialog", { name: "Page images", exact: true });
      const photo = viewer.locator("img");
      const label = viewer.locator("figcaption");
      const activate = (trigger) => (phone ? trigger.tap() : trigger.press("Enter"));
      const focused = async (trigger) =>
        trigger.elementHandle().then((el) => page.waitForFunction((node) => node === document.activeElement, el));
      const settle = () =>
        page.getByRole("dialog").evaluate(async (el) => {
          await Promise.all(el.getAnimations().map((animation) => animation.finished));
        });
      const opened = async () => {
        await photo.evaluate((img) => img.decode());
        assert.equal(await photo.getAttribute("alt"), "South bank");
        assert.equal(await label.textContent(), caption);
        assert.equal(await viewer.evaluate((el) => el.scrollWidth <= el.clientWidth), true);
        const size = await photo.boundingBox();
        assert(size.width <= width && Math.abs(size.width / size.height - 5 / 3) < 0.01);
        assert(
          size.y >= 0 && size.y + size.height <= (await label.boundingBox()).y,
          "the whole image fits above the caption",
        );
      };
      const frameResponse = page.waitForResponse(
        (res) =>
          res.request().isNavigationRequest() &&
          res.url().includes("/api/bots/errands/page/") &&
          res.url().endsWith("/notes.html"),
      );
      await page.goto(`${route}/notes.html`);
      await settle();
      const frame = page.locator("iframe");
      assert.equal(await frame.getAttribute("sandbox"), "allow-scripts allow-forms allow-popups allow-modals");
      assert.match(
        (await frameResponse).headers()["content-security-policy"],
        /^sandbox [^;]*; .*connect-src 'none'; form-action 'none'/,
      );
      assert.equal(await frame.evaluate((el) => el.contentDocument), null);
      const inPage = frame.contentFrame().getByAltText("South bank");
      await inPage.scrollIntoViewIfNeeded();
      const at = await inPage.boundingBox();
      await shot("page");
      const trigger = button("View page images");
      await focused(trigger);
      await activate(trigger);
      await photo.evaluate((img) => img.decode());
      assert.equal(await photo.getAttribute("alt"), "Spring");
      assert.equal(await label.count(), 0);
      if (phone) await button("Next image").tap();
      else await page.keyboard.press("ArrowRight");
      await opened();
      await shot("second");
      await activate(button("Actual size"));
      assert.equal((await photo.boundingBox()).width, 2000);
      assert.equal((await photo.boundingBox()).height, 1200);
      assert.equal(await label.isVisible(), true);
      await activate(button("Fit to screen"));
      await button("Next image").click();
      await photo.evaluate((img) => img.decode());
      assert.equal(await label.textContent(), "The trail in August.");
      await button("Next image").click();
      await viewer.getByText("This image couldn't be opened.").waitFor();
      await button("Previous image").click();
      await photo.evaluate((img) => img.decode());
      await page.keyboard.press("Escape");
      await viewer.waitFor({ state: "detached" });
      await focused(trigger);
      assert.deepEqual(await inPage.boundingBox(), at);
      assert.equal(page.url(), `${route}/notes.html`);
      await page.goto(`${route}/notes.md`);
      await settle();
      const inline = button("View image · South bank");
      await inline.scrollIntoViewIfNeeded();
      await inline.locator("img").evaluate((img) => img.decode());
      await inline.focus();
      const position = await inline.boundingBox();
      await activate(inline);
      await opened();
      await focused(button("Close image"));
      await shot("markdown");
      await activate(button("Close image"));
      await focused(inline);
      assert.deepEqual(await inline.boundingBox(), position);
      await inline.press("Space");
      await opened();
      await page.mouse.click(2, 105);
      await focused(inline);
      assert.deepEqual(await inline.boundingBox(), position);
      await shot("returned");
      assert.equal(page.url(), `${route}/notes.md`);
      if (!phone && theme === "dark") {
        await page.route(`${base}/api/bots/errands/page/${folder}/notes.html`, (intercept) => {
          if (intercept.request().resourceType() !== "fetch") return intercept.fallback();
          return intercept.fulfill({
            contentType: "text/html",
            body: `<img src="https://images.invalid/remote.png"><img src="/api/bots/school/page/foreign.png">
            <iframe src="https://frames.invalid/"></iframe><script src="https://scripts.invalid/x.js"></script>
            <img hidden src="removed.png"><template><img src="copy.png"></template>`,
          });
        });
        await page.goto(`${route}/notes.html`);
        await trigger.click();
        await viewer.getByText("This page has no local images.").waitFor();
        assert.equal(await photo.count(), 0);
        await page.keyboard.press("Escape");
        await focused(trigger);
        console.log("ok inert Page source, no remote or cross-bot image requests");
      }
      if (theme === "light") {
        await button("Close").click();
        await page.waitForURL(`${base}/b/errands`);
        const composer = page.getByRole("textbox", { name: "Message errands" });
        const source = `page:${folder}/south%20bank.png`;
        const title = `Survey ${folder.split("-").at(-1)} at ${width}`;
        await composer.fill(`[${title}](page:${folder}/notes.html)\n[South bank](${source})\nSurvey the south bank.`);
        await button("Send").click();
        const link = page.getByRole("link", { name: title, exact: true });
        await activate(link);
        await focused(trigger);
        await page.keyboard.press("Enter");
        await viewer.waitFor();
        await page.locator(".mrow a").filter({ hasText: title }).waitFor({ state: "attached", timeout: 40000 });
        await page.keyboard.press("Escape");
        await focused(trigger);
        await page.keyboard.press("Escape");
        await focused(link);
        const card = page
          .locator(".mrow")
          .filter({ has: link })
          .getByRole("link", { name: "south bank.png", exact: true });
        await activate(card);
        const file = page.getByRole("dialog", { name: "south bank.png" });
        await file.locator("img").evaluate((img) => img.decode());
        assert.equal(await file.locator("figcaption").count(), 0);
        assert.equal(await file.getByRole("link", { name: "Download" }).getAttribute("download"), "south bank.png");
        await button("Close").click();
        await page.waitForURL(`${base}/b/errands`);
        await focused(card);
        const blocks = ["First reading", "Second reading"].map((alt) => ({
          type: "image",
          url: source,
          alt,
          caption: `${title}, ${alt.toLowerCase()}.`,
        }));
        await composer.fill(`card: ${JSON.stringify({ title, blocks })}`);
        await button("Send").click();
        const second = page.getByRole("figure", { name: blocks[1].caption }).getByRole("link");
        await second.scrollIntoViewIfNeeded();
        await second.locator("img").evaluate((img) => img.decode());
        await activate(second);
        assert.equal(await file.locator("figcaption").textContent(), blocks[1].caption);
        assert.equal(await file.locator("img").getAttribute("alt"), blocks[1].alt);
        await shot("card");
        await page.keyboard.press("Escape");
        await focused(second);
        console.log("ok", width, "chat link, standalone file, and duplicate card images with different captions");
      }
      await page.close();
      console.log("ok", width, theme, "HTML, Markdown, caption, zoom, missing image and return");
    }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
