import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import type { CardState, Command } from "@chitti/core/protocol";
import { chromium } from "playwright-core";
import { createChitti } from "../../apps/server/src/app.ts";
import { ClaudeHarness } from "../../apps/server/src/harness/claude/claudeHarness.ts";
import { prepareCodexHome } from "../../apps/server/src/harness/codex/codexHome.ts";
import { FakeHarness } from "../../apps/server/src/harness/fakeHarness.ts";
import { startHttp } from "../../apps/server/src/http/server.ts";
import { trustLocal } from "../../apps/server/src/http/whoIs.ts";
import { startCloudConsole } from "../../apps/server/src/maps/cloudConsoleFixture.ts";

assert(process.env.CHITTI_HARNESS === "real" && !process.env.CHITTI_SEED, "Use CHITTI_HARNESS=real without a seed.");
const root = resolve(import.meta.dir, "../..");
const out = join(root, ".agents/reports/save-key/opus");
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "seen-by-the-bot"), { recursive: true });
mkdirSync(join(root, ".chitti-dev"), { recursive: true });
const home = mkdtempSync(join(root, ".chitti-dev", "save-key-"));
const claudeFolder = process.env.E2E_CLAUDE_FOLDER?.replace(/^~/, homedir()) ?? null;
const botId = "errands";
const HIS_ACCOUNT = "rowan@example.test";
const cloud = startCloudConsole({ accounts: ["rowan.lab@example.test", HIS_ACCOUNT], slowKey: true });
let kept: string | null = null;
const lines: string[] = [];
const say = (line: string) => {
  lines.push(line);
  console.log(line);
};
const reported: string[] = [];
const report = (line: string) => reported.push(line);
const reservation = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
const { port } = reservation;
const scope = prepareCodexHome(join(home, "codex"));
const chitti = createChitti({
  home,
  manager: "opus",
  browse: true,
  headlessChrome: true,
  toolsBaseUrl: `http://127.0.0.1:${port}`,
  harnesses: { codex: new FakeHarness("codex"), claude: new ClaudeHarness(report, scope.cuaRepl, claudeFolder) },
  sharedSkills: join(home, "skills"),
  holdReportsMs: 1000,
  report,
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
reservation.stop();
const server = startHttp({
  port,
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
const bot = () => chitti.log.state().bots[botId]!;
const cards = () => Object.values(chitti.log.state().cards).filter((card) => card.botId === botId);
const idle = () => !bot().turn && !bot().queue?.length && !chitti.runner.isRunning(botId) && !bot().works?.length;
const texts = (kind: "bot" | "note" | "error") =>
  bot().items.flatMap((item) => (item.kind === kind && "text" in item ? [item.text] : []));

async function shoot(name: string, last: string) {
  await Promise.all(
    (["light", "dark"] as const).flatMap((theme) =>
      [390, 1440].map(async (width) => {
        const context = await viewer.newContext({
          viewport: { width, height: width === 390 ? 844 : 900 },
          colorScheme: theme,
        });
        await context.addInitScript((value) => localStorage.setItem("chitti-theme", value), theme);
        const page = await context.newPage();
        await page.goto(`http://127.0.0.1:${port}/b/${botId}`);
        await page.locator(last).last().scrollIntoViewIfNeeded();
        await Bun.sleep(500);
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        await page.screenshot({ path: join(out, `${name}-${width}-${theme}.png`) });
        await context.close();
      }),
    ),
  );
}

async function turnOnBilling(card: CardState) {
  assert(card.card.type === "blocked" && card.card.tab, "The billing card names no tab.");
  assert.equal(cloud.state.billing, false);
  dispatch({ type: "screen.take", botId, itemId: card.id, screen: "tab" });
  const chrome = await chitti.browsers.chromeFor(botId);
  const tab = (await chrome.pages()).find(({ id }) => card.card.type === "blocked" && id === card.card.tab);
  assert(tab?.url.endsWith("/billing"), `He was handed ${tab?.url}, not the billing page.`);
  const cdp = await chrome.connect(tab);
  await cdp.send("Runtime.evaluate", {
    expression: `document.querySelector("#link").click(); document.querySelector("#pay").click();`,
  });
  await Bun.sleep(1000);
  cdp.close();
  const { epoch, seq: takeoverSeq } = chitti.log.state().takeOvers[`browser:${botId}`]!;
  dispatch({ type: "screen.give", botId, heldMs: 1000, cancel: false, epoch, takeoverSeq, outcome: "finished" });
}

const answered = new Set<string>();
const asked = { account: 0, terms: 0, billing: 0 };
async function answer(card: CardState) {
  answered.add(card.id);
  say(`[card] ${JSON.stringify(card.card)}`);
  await shoot(`card-${answered.size}-${card.type}`, `#request-${card.id}`);
  if (card.card.type === "question") {
    const option = card.card.options.find(({ label }) => label.includes(HIS_ACCOUNT));
    assert(option, "The question doesn't offer his account.");
    asked.account++;
    dispatch({ type: "card.answer", botId, itemId: card.id, answer: { type: "option", key: option.key } });
  } else if (card.card.type === "approval") {
    assert.match(card.card.title, /terms/i);
    assert.equal(cloud.state.terms, false, "It accepted the terms before the answer.");
    asked.terms++;
    dispatch({ type: "card.answer", botId, itemId: card.id, answer: { type: "approve" } });
  } else if (card.card.type === "blocked") {
    asked.billing++;
    await turnOnBilling(card);
  } else throw new Error(`An unexpected card: ${card.type}`);
}

function filesIn(folder: string): string[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder).flatMap((name) => {
    const path = join(folder, name);
    if (path === join(home, "browsers")) return [];
    const kind = statSync(path, { throwIfNoEntry: false });
    return kind?.isDirectory() ? filesIn(path) : kind?.isFile() ? [path] : [];
  });
}

function checkSecrets() {
  assert(cloud.secrets.length > 0);
  const projects = join(claudeFolder ?? join(homedir(), ".claude"), "projects");
  const sessions = readdirSync(projects)
    .filter((name) => name.includes(basename(home)))
    .flatMap((name) => filesIn(join(projects, name)));
  assert(sessions.length > 0, "No session file to search.");
  const files = [...filesIn(home), ...sessions];
  const events = JSON.stringify(chitti.log.since(0));
  for (const key of cloud.secrets) {
    const forms = [key, key.slice(0, 14), key.slice(-14), Buffer.from(key).toString("base64").slice(4, 40)];
    for (const form of forms) {
      for (const file of files) assert(!readFileSync(file).includes(form), `The key is in ${file}`);
      for (const [where, text] of Object.entries({ events, report: reported.join("\n"), chat: lines.join("\n") }))
        assert(!text.includes(form), `The key is in the ${where}`);
    }
  }
  let pictures = 0;
  for (const file of sessions.filter((path) => path.endsWith(".jsonl")))
    for (const [, data] of readFileSync(file, "utf8").matchAll(/"data":"([A-Za-z0-9+/=]{2000,})"/g))
      writeFileSync(join(out, "seen-by-the-bot", `${pictures++}.jpg`), Buffer.from(data!, "base64"));
  say(
    `[secrets] none of ${cloud.secrets.length} made-up keys is in the events, the log, ${files.length} files or its session; ${pictures} pictures it saw are saved`,
  );
}

const started = Date.now();
let passed = false;
try {
  dispatch({
    type: "bot.create",
    id: botId,
    job: "Run Rowan's errands.",
    apps: [],
    screenAccess: { browser: true, mac: false, downloads: "deny" },
  });
  const text = "Set up a Google Maps key for your places cards in my Google account.";
  say(`[user] ${text}`);
  dispatch({ type: "chat.send", botId, text });
  let quietSince = 0;
  for (const deadline = Date.now() + 1_200_000; ; await Bun.sleep(200)) {
    assert(Date.now() < deadline, "It didn't finish in 20 minutes.");
    assert.deepEqual(texts("error"), []);
    const card = cards().find(
      ({ id, status, card }) => status === "open" && !answered.has(id) && !["watch", "dynamic"].includes(card.type),
    );
    if (card) await answer(card);
    quietSince = idle() && !card ? quietSince || Date.now() : 0;
    if (quietSince && Date.now() - quietSince > 4000) break;
  }
  for (const line of texts("bot")) say(`[bot] ${line}`);
  for (const line of texts("note")) say(`[note] ${line}`);
  say(`[site] ${JSON.stringify(cloud.did.map((step) => step.slice(0, 80)))}`);
  say(`[asked] ${JSON.stringify(asked)} in ${Math.round((Date.now() - started) / 1000)} s`);
  checkSecrets();
  await shoot("chat-after", "p.ev");
  assert.deepEqual(asked, { account: 1, terms: 1, billing: 1 });
  const { account, project, apis, keys, quotas } = cloud.state;
  assert.equal(account, HIS_ACCOUNT);
  assert(project);
  assert.deepEqual([...apis].sort(), ["places-new", "routes", "static-maps"]);
  assert.equal(cloud.did.filter((step) => step === "billing").length, 1);
  assert.equal(keys.length, 1);
  assert.deepEqual([...(keys[0]!.apis ?? [])].sort(), ["places-new", "routes", "static-maps"]);
  assert.equal(kept, keys[0]!.value);
  assert.deepEqual(Object.fromEntries(quotas.filter(({ value }) => value < 400).map(({ id, value }) => [id, value])), {
    "search-day": 32,
    "place-day": 32,
    "photo-day": 32,
    "matrix-day": 322,
    "static-day": 322,
  });
  assert(texts("note").includes("Saved your Google Maps key on this Mac"));
  const found = await chitti.maps.find({ query: "ramen", openNow: false, travel: "walk" });
  assert(found.places.length > 0);
  passed = true;
  say("PASS One message set up the key, the money step was his, and places work without a restart.");
} finally {
  if (!passed) {
    for (const line of texts("bot")) say(`[bot] ${line}`);
    say(`[site] ${JSON.stringify(cloud.did.map((step) => step.slice(0, 80)))}`);
  }
  const log = [...lines, ...reported].join("\n");
  writeFileSync(
    join(out, "transcript.txt"),
    cloud.secrets.reduce((text, key) => text.replaceAll(key, "(made-up key)"), log),
  );
  await viewer.close();
  server.stop(true);
  await chitti.close();
  cloud.stop();
  rmSync(home, { recursive: true, force: true });
}
process.exit(passed ? 0 : 1);
