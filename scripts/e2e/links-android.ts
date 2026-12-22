import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { createChitti } from "../../apps/server/src/app.ts";
import { botFolder } from "../../apps/server/src/bots/folders.ts";
import { FakeHarness } from "../../apps/server/src/harness/fakeHarness.ts";
import { startHttp } from "../../apps/server/src/http/server.ts";
import { trustLocal } from "../../apps/server/src/http/whoIs.ts";
import { seedLab } from "../../apps/server/src/seed/lab.ts";

const APP = "dev.kausthubh.chitti";
const [agentDevice, serial, ...only] = process.argv.slice(2);
const times = Number(process.env.TIMES ?? 1);
assert(agentDevice && serial, "Pass the agent-device command that device_open printed, then the emulator's serial.");
const port = Number(process.env.PORT);
const base = `http://127.0.0.1:${port}`;
const out = resolve(".agents/reports/links-android");
mkdirSync(out, { recursive: true });
const home = mkdtempSync(join(tmpdir(), "chitti-links-android-"));
const chitti = createChitti({
  home,
  toolsBaseUrl: base,
  harnesses: { codex: new FakeHarness("codex", 10), claude: new FakeHarness("claude", 10) },
});
const { log } = chitti;
seedLab(log);
const server = startHttp({
  port,
  host: "127.0.0.1",
  webDist: resolve("apps/web/dist"),
  version: "test",
  chitti,
  whoIs: trustLocal,
});

const folder = botFolder(home, "research");
mkdirSync(folder, { recursive: true });
for (const name of ["applications.html", "applications.json"])
  cpSync(join("apps/server/src/pages/fixtures", name), join(folder, name));
const { url, token } = chitti.gateway.endpoint("research", "manager");
const page = { title: "Job applications", html: "applications.html", data: "applications.json" };
await chitti.gateway.handle(
  new Request(url, {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "save_page", arguments: page },
    }),
  }),
);
const pageId = Object.keys(log.state().pages ?? {})[0];
const payment = Object.values(log.state().cards).find((card) => card.type === "approval" && card.botId === "infra");
assert(pageId && payment, "The lab has a page and a payment.");

const run = promisify(execFile);
const phone = async (...args: string[]) => (await run(agentDevice, args)).stdout;
const adb = async (...args: string[]) => (await run("adb", ["-s", serial, "shell", ...args])).stdout.trim();
const running = () => adb("pidof", APP).catch(() => "");
const screen = async () => (await phone("snapshot", "-i")).split("\n");
const CHATS = '"New bot"';
async function lands(on: string) {
  let lines: string[] = [];
  for (const end = Date.now() + 12_000; Date.now() < end; await Bun.sleep(300)) {
    lines = await screen();
    if (lines.some((line) => line.includes(on))) return;
  }
  throw new Error(`Expected ${on}, saw:\n${lines.slice(0, 14).join("\n")}`);
}
const open = (path?: string) => phone("open", APP, ...(path ? [`chitti://${path}`] : []));
const systemCloses = async () => {
  await phone("home");
  await Bun.sleep(1500);
  await adb("am", "kill", APP);
  for (const end = Date.now() + 5000; await running(); await Bun.sleep(200))
    assert(Date.now() < end, "Android didn't close the app.");
};
const fromRecents = async () => {
  await phone("app-switcher");
  await Bun.sleep(1200);
  await phone("press", "640", "1300");
};
const onChats = async () => {
  await adb("am", "force-stop", APP);
  await open();
  await lands(CHATS);
};

const links = {
  chat: { path: "b/school", shows: '"Message school"' },
  card: { path: `card/infra/${payment.id}`, shows: '[button] "Close"' },
  page: { path: `live/${pageId}`, shows: '"Page options"' },
  settings: { path: "settings/calls", shows: '"Calls' },
};
const states: Record<string, () => Promise<unknown>> = {
  running: async () => {},
  "in the background": () => phone("home"),
  "closed by Android": systemCloses,
  "closed with Back": () => phone("back"),
  "stopped and swiped away": () => adb("am", "force-stop", APP),
};

const checks: Record<string, () => Promise<void>> = {};
for (const [state, reach] of Object.entries(states))
  for (const [name, link] of Object.entries(links))
    checks[`${state}: a ${name} link opens it`] = async () => {
      await onChats();
      await reach();
      await open(link.path);
      await lands(link.shows);
    };
for (const [how, reopen] of Object.entries({ Recents: fromRecents, "its icon": () => open() })) {
  checks[`old link: closed by Android, ${how} opens the chats`] = async () => {
    await adb("am", "force-stop", APP);
    await open(links.chat.path);
    await lands(links.chat.shows);
    await systemCloses();
    await reopen();
    await lands(CHATS);
  };
  checks[`old link: closed with Back, ${how} opens the chats`] = async () => {
    await adb("am", "force-stop", APP);
    await open(links.chat.path);
    await lands(links.chat.shows);
    await phone("back");
    await Bun.sleep(500);
    await phone("back");
    await Bun.sleep(1000);
    await reopen();
    await lands(CHATS);
  };
}

const picked = Object.entries(checks).filter(([name]) => !only.length || only.some((part) => name.includes(part)));
assert(picked.length, `No check is called that. There are:\n${Object.keys(checks).join("\n")}`);
let failed = 0;
try {
  for (const [name, check] of Array.from({ length: times }, () => picked).flat())
    await check().then(
      () => console.log(`ok   ${name}`),
      async (error: Error) => {
        failed++;
        await phone("screenshot", join(out, `${name.replace(/[^a-z]+/gi, "-")}.png`));
        console.log(`FAIL ${name}\n${error.message}`);
      },
    );
} finally {
  await server.stop(true);
  await chitti.close();
  rmSync(home, { recursive: true, force: true });
}
const ran = picked.length * times;
console.log(`${ran - failed} of ${ran} passed`);
process.exit(failed ? 1 : 0);
