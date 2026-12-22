import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, firefox, type Locator } from "playwright-core";
import { createChitti } from "../../apps/server/src/app.ts";
import { FakeHarness } from "../../apps/server/src/harness/fakeHarness.ts";
import { startHttp } from "../../apps/server/src/http/server.ts";
import { trustLocal } from "../../apps/server/src/http/whoIs.ts";

const engine = process.argv[2] === "firefox" ? "firefox" : "chrome";
const out = resolve(".agents/reports/card-own-page");
mkdirSync(out, { recursive: true });
const home = mkdtempSync(join(tmpdir(), "chitti-own-page-"));
const page = (title: string, color: string) =>
  new Response(
    `<!doctype html><title>${title}</title><style>body{margin:0;background:${color};font:32px system-ui;color:white}h1{padding:24px}input{position:fixed;inset:35% 10%;font:inherit;padding:20px}</style><h1>${title}</h1><input aria-label="Answer"><p id="t"></p><script>setInterval(()=>t.textContent=Date.now(),200)</script>`,
    { headers: { "content-type": "text/html" } },
  );
const sites = Bun.serve({
  port: 0,
  fetch: (request) =>
    new URL(request.url).hostname === "localhost"
      ? page("Sign in", "rgb(20, 90, 200)")
      : page("Application form", "rgb(200, 60, 20)"),
});
function boot() {
  const app = createChitti({
    home,
    toolsBaseUrl: "http://127.0.0.1:0",
    harnesses: { codex: new FakeHarness("codex", 5) },
  });
  const http = startHttp({
    port: 0,
    host: "127.0.0.1",
    webDist: resolve("apps/web/dist"),
    version: "own-page",
    chitti: app,
    whoIs: trustLocal,
  });
  return { app, http };
}
let { app, http } = boot();
const browser =
  engine === "firefox"
    ? await firefox.launch({ headless: true })
    : await chromium.launch({ channel: "chrome", headless: true });

async function until(check: () => boolean | Promise<boolean>, label: string, ms = 15_000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await check()) return;
    await Bun.sleep(100);
  }
  throw new Error(`Timed out: ${label}`);
}

async function needYou(args: object, signal?: AbortSignal): Promise<string> {
  const { url, token } = app.gateway.endpoint("jobs", "worker");
  const response = await app.gateway.handle(
    new Request(url, {
      signal,
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({ id: 1, method: "tools/call", params: { name: "need_you", arguments: args } }),
    }),
  );
  return (await response.json()).result.content[0].text;
}

const colorOf = (picture: Locator) =>
  picture.evaluate((node) => {
    const image = node as HTMLImageElement;
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0);
    const [red, , blue] = context.getImageData(image.naturalWidth - 12, 12, 1, 1).data;
    return blue! > red! ? "sign-in" : "form";
  });

try {
  assert(app.dispatch(crypto.randomUUID(), { type: "bot.create", id: "jobs", job: "Apply", apps: [] }).ok);
  let chrome = await app.browsers.chromeFor("jobs");
  const signIn = await chrome.open(`http://localhost:${sites.port}/login`);
  const form = await chrome.open(`http://127.0.0.1:${sites.port}/apply`);
  await until(async () => (await chrome.textOf(form)).includes("Application form"), "the form");
  await until(async () => (await chrome.textOf(signIn)).includes("Sign in"), "the sign-in page");
  assert.equal((await chrome.activePage(await chrome.pages()))?.id, form.id);
  const typedIn = async (tab: typeof form) => {
    const cdp = await chrome.connect(tab);
    const { result } = await cdp.send<{ result: { value: string } }>("Runtime.evaluate", {
      expression: "document.querySelector('input').value",
    });
    cdp.close();
    return result.value;
  };

  const inFront = async (tab: typeof form) => {
    const cdp = await chrome.connect(tab);
    await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: false });
    const others = (await chrome.pages()).filter((page) => page.id !== tab.id);
    const { result } = await cdp.send<{ result: { value: boolean } }>("Runtime.evaluate", {
      expression: "document.visibilityState === 'visible'",
    });
    cdp.close();
    return result.value && (await chrome.activePage(others)) === null;
  };

  const unsure = await needYou({ reason: "Type your password." });
  assert(unsure.includes(signIn.id) && unsure.includes(form.id), unsure);
  const ask = { reason: "Type your password so I can go on.", site: "localhost" };
  const openCard = () => Object.values(app.log.state().cards).find(({ status }) => status === "open")?.card;
  const itsTab = () => {
    const card = openCard();
    return card?.type === "blocked" ? card.tab : undefined;
  };
  const serverStops = new AbortController();
  const cut = needYou(ask, serverStops.signal);
  await until(() => itsTab() === signIn.id, "the first card");
  await app.browsers.sweep(Date.now() + 12 * 60_000);
  assert(await chrome.running(), "a waiting card keeps Chrome open through the idle sweep");
  app.keepWaitingTabs();
  serverStops.abort();
  await cut;
  await http.stop(true);
  await app.close({ restarting: true });
  ({ app, http } = boot());
  const adopted = await app.browsers.peek("jobs");
  assert.equal(adopted?.endpoint, chrome.endpoint, "the same Chrome after a restart");
  chrome = adopted!;
  const waiting = needYou(ask);
  await until(() => itsTab() === signIn.id, "the card after the restart");
  console.log(
    `ok ${engine}: a waiting card's tab outlives the idle sweep and a restart, and the next card is about it`,
  );

  const tab = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await tab.goto(`http://127.0.0.1:${http.port}/b/jobs`);
  const picture = tab.locator(".cshot img");
  await picture.waitFor();
  for (let second = 0; second < 4; second++) {
    assert.equal(await colorOf(picture), "sign-in", "the card's picture is its own page");
    await Bun.sleep(700);
  }
  let hidden = 0;
  const looks = setInterval(async () => {
    if ((await chrome.activePage([signIn])) === null) hidden++;
  }, 250);
  const first = await picture.getAttribute("src");
  await until(async () => (await picture.getAttribute("src")) !== first, "a live picture from a tab behind another");
  await tab.screenshot({ path: join(out, `${engine}-card.png`) });
  await Bun.sleep(5000);
  clearInterval(looks);
  console.log(`ok ${engine}: the card's tab said it was in the background ${hidden} times of about 20 while watched`);
  assert(hidden >= 18, "watching a card's tab doesn't make it look like the front tab");
  console.log(`ok ${engine}: the card shows its own page, live, while another job's tab is in front`);

  const later = await chrome.open(`http://127.0.0.1:${sites.port}/apply?second`);
  await picture.dispatchEvent("click");
  await tab.locator(".vpage:not(.off)").waitFor();
  await tab.locator(".viewer").getByRole("button", { name: "Take over", exact: true }).click();
  await tab.locator(".viewer.driving").waitFor();
  const stage = tab.locator(".vpage img");
  await until(async () => (await stage.count()) === 1 && (await colorOf(stage)) === "sign-in", "the viewer");
  await until(async () => (await tab.locator(".vpage:not(.off)").count()) === 1, "a live viewer");
  await Bun.sleep(1500);
  assert.equal(await colorOf(stage), "sign-in", "Take over stays on the card's page");
  assert(await inFront(signIn), "his page comes to the front");
  const box = (await stage.boundingBox())!;
  await tab.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await tab.keyboard.type("only-here", { delay: 30 });
  await until(async () => (await typedIn(signIn)) === "only-here", "typing reaches the card's page");
  assert.deepEqual([await typedIn(form), await typedIn(later)], ["", ""]);
  await tab.screenshot({ path: join(out, `${engine}-take-over.png`) });
  console.log(`ok ${engine}: Take over types in the card's page and nowhere else`);

  await chrome.close(signIn);
  const closed = "The tab this card is about is closed.";
  await tab.locator(".cshot").getByText(closed).waitFor();
  await tab.locator(".viewer").getByText(closed).waitFor();
  await Bun.sleep(1500);
  assert.equal(await tab.locator(".vpage, .viewer .vwait i").count(), 0, "no old picture and no spinner");
  assert.equal(await tab.locator(".viewer").getByText("Connecting", { exact: true }).count(), 0);
  await tab.screenshot({ path: join(out, `${engine}-closed.png`) });
  await tab.locator(".vtitle button").click();
  await tab.getByRole("menuitemradio", { name: "Application form" }).first().click();
  await until(async () => (await colorOf(stage)) === "form", "the tab he picks comes up");
  console.log(`ok ${engine}: with the card's page closed he picks another tab himself`);
  await tab.locator(".viewer").getByRole("button", { name: "Hand back", exact: true }).click();
  assert.match(await waiting, /Kausthubh/);
  console.log(`ok ${engine}: a closed page is said, not replaced, and Hand back still answers the bot`);
} catch (error) {
  await browser
    .contexts()[0]
    ?.pages()[0]
    ?.screenshot({ path: join(out, `${engine}-failed.png`) });
  throw error;
} finally {
  await browser.close();
  await app.close();
  http.stop(true);
  sites.stop(true);
  rmSync(home, { recursive: true, force: true });
}
