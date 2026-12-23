import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Command } from "@chitti/core/protocol";
import { chromium } from "playwright-core";
import { createChitti } from "../../apps/server/src/app.ts";
import { FakeHarness } from "../../apps/server/src/harness/fakeHarness.ts";
import { startHttp } from "../../apps/server/src/http/server.ts";
import { trustLocal } from "../../apps/server/src/http/whoIs.ts";
import { startCloudConsole } from "../../apps/server/src/maps/cloudConsoleFixture.ts";

const holdPort = Number(process.argv[2] ?? 0);
const root = resolve(import.meta.dir, "../..");
const out = join(root, ".agents/reports/save-key/cards");
mkdirSync(out, { recursive: true });
const home = mkdtempSync(join(tmpdir(), "chitti-save-key-cards-"));
const botId = "errands";
const cloud = startCloudConsole({ accounts: ["rowan@example.test"] });
let kept: string | null = null;
const chitti = createChitti({
  home,
  toolsBaseUrl: "http://127.0.0.1:1",
  harnesses: { claude: new FakeHarness("claude", 1), codex: new FakeHarness("codex", 1) },
  headlessChrome: true,
  mapsConsole: cloud.url,
  maps: {
    key: {
      read: async () => kept,
      write: async (key) => {
        kept = key;
      },
    },
    fetch: cloud.google,
  },
});
const server = startHttp({
  port: holdPort,
  host: "127.0.0.1",
  webDist: join(root, "apps/web/dist"),
  version: "test",
  chitti,
  whoIs: trustLocal,
});
const viewer = await chromium.launch({ channel: "chrome", headless: true });
const dispatch = (command: Command) => {
  const receipt = chitti.dispatch(crypto.randomUUID(), command);
  assert.equal(receipt.ok, true, JSON.stringify(receipt));
};
async function tool(name: string, args: object): Promise<string> {
  const { url, token } = chitti.gateway.endpoint(botId, "manager");
  const response = await chitti.gateway.handle(
    new Request(url, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ id: 1, method: "tools/call", params: { name, arguments: args } }),
    }),
  );
  return (await response.json()).result.content[0].text;
}
const openCard = async () => {
  for (let n = 0; n < 200; n++) {
    const card = Object.values(chitti.log.state().cards).findLast(({ status }) => status === "open");
    if (card) return card;
    await Bun.sleep(50);
  }
  throw new Error("no card");
};
async function shoot(name: string) {
  await Promise.all(
    (["light", "dark"] as const).flatMap((theme) =>
      [390, 1440].map(async (width) => {
        const context = await viewer.newContext({
          viewport: { width, height: width === 390 ? 844 : 900 },
          colorScheme: theme,
        });
        await context.addInitScript((value) => localStorage.setItem("chitti-theme", value), theme);
        const page = await context.newPage();
        await page.goto(`http://127.0.0.1:${server.port}/b/${botId}`);
        await page
          .locator(name === "saved" ? "p.ev" : ".acard")
          .last()
          .waitFor();
        await Bun.sleep(900);
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        await page.screenshot({ path: join(out, `${name}-${width}-${theme}.png`) });
        await context.close();
      }),
    ),
  );
  if (!holdPort) return;
  console.log(`hold ${name}: press Enter for the next one`);
  for await (const _ of console) break;
}

try {
  dispatch({ type: "bot.create", id: botId, job: "Run Rowan's errands.", apps: [] });
  const chrome = await chitti.browsers.chromeFor(botId);
  const tab = await chrome.open(cloud.url);
  const drive = async (path: string, script = "0") => {
    const cdp = await chrome.connect(tab);
    await cdp.send("Page.navigate", { url: `${cloud.url}${path}` });
    await Bun.sleep(700);
    await cdp.send("Runtime.evaluate", { expression: script });
    await Bun.sleep(700);
    cdp.close();
  };
  await drive("");
  void tool("confirm_action", {
    action: "other",
    title: "Accept Google Cloud's terms for your account?",
    site: cloud.url,
    why: "Set up a Google Maps key for places cards",
    details: [{ label: "Account", value: "rowan@example.test" }],
  });
  const terms = await openCard();
  await shoot("terms");
  dispatch({ type: "card.answer", botId, itemId: terms.id, answer: { type: "approve" } });
  Object.assign(cloud.state, { terms: true, project: "Chitti Maps" });

  await drive("billing");
  const handed = tool("need_you", {
    reason: "Google wants a billing account before Maps works. Chitti stops before the free monthly amount runs out.",
    why: "Set up a Google Maps key for places cards",
    where: "tab",
    site: "127.0.0.1",
    control: "Link a billing account",
  });
  await openCard();
  await shoot("billing");
  dispatch({ type: "screen.take", botId, itemId: (await openCard()).id, screen: "tab" });
  cloud.state.billing = true;
  const { epoch, seq: takeoverSeq } = chitti.log.state().takeOvers[`browser:${botId}`]!;
  dispatch({ type: "screen.give", botId, heldMs: 1000, cancel: false, epoch, takeoverSeq, outcome: "finished" });
  await handed;

  cloud.state.apis.push("places-new", "routes", "static-maps");
  const makeKey = `document.querySelector("#newKey").click(); document.querySelector("#make").click();`;
  const save = async () => {
    const listed = await tool("save_key", { service: "google-maps" });
    const ref = /^(\w+) "Your API key/m.exec(listed)?.[1];
    assert(ref, listed);
    return tool("save_key", { service: "google-maps", key: ref });
  };
  await drive("credentials", makeKey);
  assert.match(await save(), /^saved\. /);
  assert.equal(kept, cloud.secrets[0]);
  await shoot("saved");
  await drive("credentials", makeKey);
  const replacing = save();
  const replace = await openCard();
  await shoot("replace");
  dispatch({ type: "card.answer", botId, itemId: replace.id, answer: { type: "approve" } });
  assert.match(await replacing, /^saved\. /);
  assert.equal(kept, cloud.secrets[1]);
  console.log("PASS terms, billing, saved line and replace card");
} finally {
  await viewer.close();
  server.stop(true);
  await chitti.close();
  cloud.stop();
  rmSync(home, { recursive: true, force: true });
}
process.exit(0);
