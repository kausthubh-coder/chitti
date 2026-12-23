import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, firefox, type Page } from "playwright-core";
import { createChitti } from "../../apps/server/src/app.ts";
import type { Accounts } from "../../apps/server/src/connections/accounts.ts";
import { FakeHarness } from "../../apps/server/src/harness/fakeHarness.ts";
import { startHttp } from "../../apps/server/src/http/server.ts";
import { trustLocal } from "../../apps/server/src/http/whoIs.ts";
import { fakeOp, fakeToken } from "../../apps/server/src/logins/fakeOp.ts";
import { passkeyStore } from "../../apps/server/src/logins/passkeys.ts";
import { MAILED_CODE, startSignInSite } from "../../apps/server/src/logins/signInFixture.ts";
import { onePassword } from "../../apps/server/src/logins/vault.ts";

const out = resolve(".agents/reports/grok-runtime/private-box");
mkdirSync(out, { recursive: true });
const engine = process.argv[2] === "firefox" ? "firefox" : "chrome";
const email = "student@example.test";
const password = `pw-${crypto.randomUUID()}`;
const site = startSignInSite({ email, password, totp: "JBSWY3DPEHPK3PXP" });
const host = new URL(site.url).hostname;
const home = mkdtempSync(join(tmpdir(), "chitti-private-box-"));
const reservation = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
const port = reservation.port;
const inbox: object[] = [];
const accounts = {
  connections: async () => [
    { id: "gmail_1", name: "school", integration: "gmail", identityLabel: null, lastHealth: { status: "active" } },
  ],
  call: async () => ({ text: "", isError: false, structuredResult: { messages: inbox } }),
} as unknown as Accounts;
const chitti = createChitti({
  accounts,
  home,
  toolsBaseUrl: `http://127.0.0.1:${port}`,
  headlessChrome: true,
  harnesses: { codex: new FakeHarness("codex", 12), claude: new FakeHarness("claude", 12) },
  logins: {
    source: onePassword(fakeToken(), fakeOp().command),
    passkeys: passkeyStore(join(home, "passkeys.enc"), async () => Buffer.alloc(32, 7)),
  },
});
reservation.stop();
const server = startHttp({
  port,
  host: "127.0.0.1",
  webDist: resolve("apps/web/dist"),
  version: "test",
  chitti,
  whoIs: trustLocal,
});
const base = `http://127.0.0.1:${port}`;
const botId = "school";
assert(chitti.dispatch("school", { type: "bot.create", id: botId, job: "Check courses", apps: [] }).ok);

async function signIn(args: object, who = botId): Promise<string> {
  const { url, token } = chitti.gateway.endpoint(who, "manager");
  const response = await fetch(url, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ id: 1, method: "tools/call", params: { name: "sign_in", arguments: args } }),
  });
  return (await response.json()).result.content[0].text;
}
const chrome = await chitti.browsers.chromeFor(botId);
const tab = await chrome.open("about:blank");
async function go(url: string) {
  const cdp = await chrome.connect(tab);
  await cdp.send("Page.navigate", { url });
  cdp.close();
  await Bun.sleep(500);
}
async function passwordPage() {
  const cdp = await chrome.connect(tab);
  await cdp.send("Page.navigate", { url: `${site.url}/login` });
  await Bun.sleep(400);
  await cdp.send("Runtime.evaluate", {
    expression: `document.querySelector("[name=email]").value = ${JSON.stringify(email)}; document.querySelector("form").requestSubmit();`,
  });
  cdp.close();
  await Bun.sleep(500);
}
const tabText = async () => chrome.textOf((await chrome.pages()).find((page) => page.id === tab.id)!);
async function askHim() {
  const listed = await signIn({ site: host });
  const ref = (type: string) => new RegExp(`^(\\S+) ${type} `, "m").exec(listed)![1]!;
  return signIn({
    site: host,
    reason: "Download the Atlas guide.",
    fields: { password: ref("password"), submit: ref("button") },
    ask_him: { account: email },
  });
}
const openCard = async () => {
  for (let n = 0; n < 200; n++) {
    const card = Object.values(chitti.log.state().cards).findLast((item) => item.status === "open");
    if (card) return card;
    await Bun.sleep(50);
  }
  throw new Error("no card");
};
function filesWith(secret: string, folder = home): string[] {
  return readdirSync(folder).flatMap((name) => {
    const path = join(folder, name);
    if (path === join(home, "browsers")) return [];
    const kind = statSync(path);
    if (kind.isDirectory()) return filesWith(secret, path);
    return kind.isFile() && readFileSync(path).includes(secret) ? [path] : [];
  });
}

const browser = await (engine === "chrome"
  ? chromium.launch({ channel: "chrome", headless: true })
  : firefox.launch({ headless: true }));
const heard: string[] = [];
let failed = false;
const mail = (code: string) =>
  inbox.push({
    messageTimestamp: Date.now(),
    sender: `Test site <no-reply@${host}>`,
    subject: "Your code",
    messageText: `Your code is ${code}.`,
  });
async function codeAfter(
  who: string,
  openCodePage: (cdp: Awaited<ReturnType<typeof chrome.connect>>) => Promise<unknown>,
) {
  assert(chitti.dispatch(who, { type: "bot.create", id: who, job: "Check courses", apps: ["gmail/school"] }).ok);
  const own = await chitti.browsers.chromeFor(who);
  const cdp = await own.connect(await own.open(`${site.url}/mailed/login`));
  await Bun.sleep(1_500);
  mail(MAILED_CODE);
  await openCodePage(cdp);
  await Bun.sleep(3_000);
  cdp.close();
  const listed = await signIn({ site: host }, who);
  const [, code] = /^(\S+) text "Code"/m.exec(listed)!;
  const [, submit] = /^(\S+) button /m.exec(listed)!;
  return Promise.race([
    signIn({ site: host, fields: { code, submit } }, who),
    Bun.sleep(8_000).then(() => "still looking, or waiting for him"),
  ]);
}
try {
  mail("111222");
  await Bun.sleep(1_500);
  const afterScript = await codeAfter("library", (cdp) =>
    cdp.send("Runtime.evaluate", {
      expression: `setTimeout(() => { location.href = "/mailed/login/code"; }, 2000)`,
    }),
  );
  assert(afterScript.startsWith("Chitti filled the emailed code"), afterScript);
  console.log(
    "ok a code mailed by a script that opens the code page two seconds later is typed, and the older one isn't",
  );
  await Bun.sleep(1_500);
  const startedOver = await codeAfter("garden", async (cdp) => {
    await Bun.sleep(1_500);
    await cdp.send("Page.navigate", { url: `${site.url}/mailed/login/code` });
  });
  assert.equal(startedOver, "still looking, or waiting for him");
  console.log("ok a code from before the bot opened the page itself is not typed");
  inbox.length = 0;
  assert(chitti.dispatch("mail", { type: "bot.update", botId, patch: { apps: ["gmail/school"] } }).ok);
  await go(`${site.url}/mailed/login/code`);
  mail(MAILED_CODE);
  await Bun.sleep(3_000);
  const listed = await signIn({ site: host });
  const [, code] = /^(\S+) text "Code"/m.exec(listed)!;
  const [, submit] = /^(\S+) button /m.exec(listed)!;
  const mailed = await Promise.race([
    signIn({ site: host, fields: { code, submit } }),
    Bun.sleep(10_000).then(() => "still looking, or waiting for him"),
  ]);
  heard.push(mailed);
  assert(mailed.startsWith("Chitti filled the emailed code"), mailed);
  assert(site.seen.includes("/mailed/login/code code=ok"));
  console.log("ok a code mailed before sign_in was called is found and typed with no card");

  for (const theme of ["light", "dark"] as const)
    for (const width of [390, 1440]) {
      const prefix = `${engine}-${theme}-${width}`;
      const ctx = await browser.newContext({
        viewport: { width, height: width === 390 ? 844 : 900 },
        colorScheme: theme,
      });
      await ctx.addInitScript((value) => localStorage.setItem("chitti-theme", value), theme);
      const page: Page = await ctx.newPage();
      page.setDefaultTimeout(10_000);
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("websocket", (socket) => socket.on("framereceived", ({ payload }) => heard.push(String(payload))));
      const shot = async (name: string) => {
        await page.screenshot({ path: join(out, `${prefix}-${name}.png`) });
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      };
      await page.goto(`${base}/b/${botId}`);

      await passwordPage();
      const entered = askHim();
      const first = page.locator(`#request-${(await openCard()).id}`);
      await first.getByText(`${host} wants the password for ${email}.`).waitFor();
      const box = first.getByLabel("Password", { exact: true });
      assert.equal(await box.getAttribute("type"), "password");
      assert.equal(await first.getByRole("button", { name: "Take over" }).count(), 0);
      await shot("asking");
      await box.fill(password);
      await shot("typed");
      await box.press("Enter");
      const result = await entered;
      heard.push(result);
      assert(result.includes("the sign-in form is gone"), result);
      assert((await tabText()).includes(`Welcome, ${email}`));
      await page.getByText("Entered it", { exact: true }).last().waitFor();
      await shot("entered");

      await passwordPage();
      const moved = askHim();
      const second = page.locator(`#request-${(await openCard()).id}`);
      await second.getByLabel("Password", { exact: true }).fill(password);
      await go(`http://localhost:${site.port}/login`);
      const seen = site.seen.length;
      await second.getByRole("button", { name: "Enter", exact: true }).click();
      const refusal = await moved;
      heard.push(refusal);
      assert(refusal.startsWith("The page changed, so nothing was filled."), refusal);
      assert.equal(site.seen.length, seen);
      await page.waitForFunction(() => !document.querySelector(".acard input[type=password]"));
      await shot("moved");

      await passwordPage();
      const declined = askHim();
      const third = page.locator(`#request-${(await openCard()).id}`);
      await third.getByRole("button", { name: "Not now", exact: true }).click();
      assert((await declined).startsWith("He closed the card without typing it."));
      assert(chitti.dispatch(crypto.randomUUID(), { type: "chat.send", botId, text: "Try again" }).ok);
      await Bun.sleep(300);
      assert.deepEqual(errors, []);
      console.log("ok", prefix, "typed it, page moved, Not now");
      await ctx.close();
    }
  for (const secret of [password, MAILED_CODE]) {
    assert(!heard.join().includes(secret), "a secret came back in a message");
    assert.deepEqual(filesWith(secret), []);
  }
  console.log("ok neither secret is in a tool result, a message to the web app or a Chitti file");
} catch (error) {
  failed = true;
  console.error(String(error).replaceAll(password, "[password]"));
} finally {
  await browser.close();
  server.stop(true);
  await chitti.close();
  site.stop();
  rmSync(home, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
