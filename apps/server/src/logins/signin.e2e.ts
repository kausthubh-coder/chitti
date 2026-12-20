import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { createChitti } from "../app.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import { startHttp } from "../http/server.ts";
import { trustLocal } from "../http/whoIs.ts";
import { fakeOp, totpNow } from "./fakeOp.ts";
import { inspectLogin } from "./loginTools.ts";
import { passkeyStore } from "./passkeys.ts";
import { onePassword, runCommand, typeCredentials } from "./vault.ts";

const realVault = process.env.CHITTI_VAULT_PROOF === "1";
const hold = process.env.CHITTI_PROOF_HOLD === "1";
const port = Number(process.env.PORT);
if (!port || port === 4870) throw new Error("Use the worktree PORT from setup.");
if (!process.env.CHITTI_HOME || process.env.CHITTI_HOME.includes("/.chitti/"))
  throw new Error("Use the worktree CHITTI_HOME from setup.");
if (realVault && hold) throw new Error("Hold mode runs only with the test vault.");
const home = resolve(process.env.CHITTI_HOME, `signin-proof-${Date.now()}`);
const evidence = resolve(".agents/reports/signin");
mkdirSync(evidence, { recursive: true });
const host = `signin${String(Date.now()).slice(-6)}.localhost`;
const password = randomBytes(24).toString("base64url");
const username = "throwaway@chitti.test";
const authenticator = "JBSWY3DPEHPK3PXP";
const sms = String(100000 + (randomBytes(3).readUIntBE(0, 3) % 900000));
const seen = { logins: 0, sms: false, totp: false };
const loginsSeen = () => seen.logins;
const html = (body: string) =>
  new Response(`<!doctype html><meta charset="utf-8"><title>Throwaway sign-in</title>${body}`, {
    headers: { "content-type": "text/html" },
  });
const fixture = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(req): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === "/login" && req.method === "POST") {
      const f = await req.formData();
      if (f.get("username") !== username || f.get("password") !== password) return html("<h1>Wrong login</h1>");
      seen.logins++;
      return html(
        '<h1>Check your messages</h1><p>We texted a code to •••-4282.</p><form method="post" action="/sms"><input name="sms-code" autocomplete="one-time-code"><button>Verify</button></form>',
      );
    }
    if (url.pathname === "/sms" && req.method === "POST") {
      seen.sms = (await req.formData()).get("sms-code") === sms;
      return html(
        '<h1>Authenticator app</h1><form method="post" action="/totp"><input name="otp" autocomplete="one-time-code"><button>Verify</button></form>',
      );
    }
    if (url.pathname === "/totp" && req.method === "POST") {
      const code = (await req.formData()).get("otp");
      seen.totp = code === totpNow(authenticator) || code === totpNow(authenticator, Date.now() - 30_000);
      return html("<h1>Signed in successfully</h1>");
    }
    if (url.pathname === "/sms-page")
      return html(
        '<h1>Check your messages</h1><p>We texted a code to •••-4282.</p><form method="post" action="/sms"><input name="sms-code" autocomplete="one-time-code"><button>Verify</button></form>',
      );
    if (url.pathname === "/phone")
      return html("<h1>Approve sign in request</h1><p>Open your authenticator app and enter the number shown: 42</p>");
    if (url.pathname === "/done") return html("<h1>Signed in successfully</h1>");
    if (url.pathname === "/review")
      return html(
        '<form method="post" onsubmit="return false"><input type="email"><input type="password"><button>Sign in</button></form>',
      );
    if (url.pathname === "/purchase")
      return html(
        '<form method="post" onsubmit="return false"><input type="email"><input type="password"><button>Pay now</button></form>',
      );
    if (url.pathname === "/newsletter")
      return html('<form method="post" onsubmit="return false"><input type="email"><button>Submit</button></form>');
    if (url.pathname === "/ambiguous")
      return html(
        '<form method="post" onsubmit="return false"><input type="password"><button>Sign in</button></form>'.repeat(2),
      );
    if (url.pathname === "/frame") return html(`<iframe src="http://127.0.0.1:${fixture.port}/"></iframe>`);
    if (url.pathname === "/username")
      return html(
        `<input autocomplete="username"><button disabled onclick="if(document.querySelector('input').value)location.href='/password'">Next</button><script>document.querySelector("input").oninput=()=>document.querySelector("button").disabled=false</script>`,
      );
    if (url.pathname === "/password")
      return html('<form method="post" action="/done"><input type="password"><button disabled>Log in</button></form>');
    if (url.pathname === "/unsafe")
      return html(
        '<form method="post" action="https://example.com"><input name="username" type="email"><input name="password" type="password"><button>Sign in</button></form>',
      );
    return html(
      '<h1>Throwaway course site</h1><form method="post" action="/login"><label>Email<input name="username" type="email"></label><label>Password<input name="password" type="password"></label><button>Sign in</button></form>',
    );
  },
});
const site = `http://${host}:${fixture.port}`;
const memory = fakeOp();
let created: string | null = null;
const vault = realVault
  ? onePassword("agent", async (binary, args, token, input) => {
      const out = await runCommand(binary, args, token, input);
      if (args[1] === "create") created = (JSON.parse(out) as { id: string }).id;
      return out;
    })
  : onePassword("agent", memory.command);
const app = createChitti({
  home,
  toolsBaseUrl: `http://127.0.0.1:${port}`,
  harnesses: { codex: new FakeHarness("codex", 10) },
  headlessChrome: true,
  logins: {
    source: vault,
    passkeys: passkeyStore(join(home, "passkeys.enc"), async () => Buffer.alloc(32, 7)),
  },
});
for (const id of hold ? ["school", "inbox", "study"] : ["school", "inbox"])
  app.dispatch(crypto.randomUUID(), { type: "bot.create", id, about: "Private sign-in proof", apps: [] });
const chrome = await app.browsers.chromeFor("school");
const inboxChrome = await app.browsers.chromeFor("inbox");
const server = startHttp({
  port,
  host: "127.0.0.1",
  webDist: resolve("apps/web/dist"),
  version: "signin-proof",
  chitti: app,
  whoIs: trustLocal,
});
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();

function check(value: unknown, label: string): asserts value {
  if (!value) throw new Error(`FAILED: ${label}`);
  console.log(`ok: ${label}`);
}
async function signIn(botId: string, siteHost = host, reason?: string, tabId?: string) {
  const endpoint = app.gateway.endpoint(botId);
  const res = await fetch(endpoint.url, {
    method: "POST",
    headers: { authorization: `Bearer ${endpoint.token}`, "content-type": "application/json" },
    timeout: false,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: crypto.randomUUID(),
      method: "tools/call",
      params: { name: "sign_in", arguments: { site: siteHost, reason, tabId } },
    }),
  });
  return JSON.stringify(await res.json());
}
async function themed(name: string) {
  for (const theme of ["light", "dark"])
    for (const width of [1440, 390]) {
      await page.evaluate((t) => localStorage.setItem("chitti-theme", t), theme);
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.reload();
      await page.waitForTimeout(400);
      await page.screenshot({ path: join(evidence, `${name}-${width}-${theme}.png`) });
    }
}
let signInTab: string;
async function navigate(path: string) {
  const target = (await chrome.pages()).find((p) => p.id === signInTab)!;
  const connection = await chrome.connect(target);
  await connection.send("Page.navigate", { url: `${site}${path}` });
  connection.close();
  for (let n = 0; n < 40 && (await chrome.pages()).find((p) => p.id === target.id)?.url !== `${site}${path}`; n++)
    await Bun.sleep(50);
  await Bun.sleep(200);
}
const openCard = (botId: string) =>
  app.log.state().bots[botId]!.items.findLast((i) => i.kind === "card" && !i.answer) ?? null;

try {
  const review = await chrome.open(`${site}/review`);
  signInTab = review.id;
  await Bun.sleep(300);
  const reviewed = await chrome.connect(review);
  try {
    const initial = (await inspectLogin(reviewed, host)).destinations?.login;
    check(initial, "the review page has one sign-in form");
    for (const path of ["/review", "/purchase", "/ambiguous", "/newsletter"]) {
      await navigate(path);
      const refused = await typeCredentials(
        reviewed,
        host,
        { username, password },
        path === "/review" ? initial : null,
      ).then(
        () => false,
        () => true,
      );
      const empty = await reviewed.send<{ result: { value: boolean } }>("Runtime.evaluate", {
        expression: "[...document.querySelectorAll('input')].every(i => i.value === '')",
        returnByValue: true,
      });
      check(refused && empty.result.value, `${path} refuses a stale or unsafe fill and leaves every field empty`);
    }
  } finally {
    reviewed.close();
  }
  await navigate("/");
  await page.goto(`http://127.0.0.1:${port}/b/school`);

  const first = signIn("school");
  await page.getByRole("button", { name: "Open", exact: true }).waitFor();
  await themed("login-card");
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await page.getByRole("form", { name: /Sign in to/ }).waitFor();
  for (const theme of ["light", "dark"])
    for (const width of [1440, 390]) {
      await page.evaluate((t) => {
        localStorage.setItem("chitti-theme", t);
        document.documentElement.dataset.theme = t;
      }, theme);
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.waitForTimeout(300);
      await page.screenshot({ path: join(evidence, `login-form-${width}-${theme}.png`) });
    }
  await page.getByLabel("Email or username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Show password" }).click();
  check((await page.getByLabel("Password", { exact: true }).getAttribute("type")) === "text", "show toggle reveals");
  await page.getByRole("button", { name: "Hide password" }).click();
  const save = page.getByLabel("Save to 1Password (agent vault)");
  const setupKey = page.getByLabel("Authenticator setup key (optional)");
  check(!(await save.isChecked()), "login saving requires an explicit choice");
  check(!(await setupKey.count()), "the setup key stays out of the one-time form");
  await save.click();
  await setupKey.fill("discard-on-toggle");
  await save.click();
  check(!(await setupKey.count()), "turning off save removes the setup key");
  await save.click();
  check((await setupKey.inputValue()) === "", "turning save back on starts with an empty key");
  await setupKey.fill(authenticator);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("form", { name: /Sign in to/ }).waitFor({ state: "hidden", timeout: 15_000 });
  const firstResult = await first;
  console.log("school sign_in returned:", firstResult);
  check(firstResult.includes("saved:") && !firstResult.includes(password), "bot hears 'saved', never the password");
  check(
    firstResult.includes("SMS") && !JSON.stringify(JSON.parse(firstResult).result).includes("4282"),
    "only the next challenge reaches the bot",
  );
  check(loginsSeen() === 1, "the test site got the typed login");
  const items = (await vault.list(true)).filter((i) => i.hosts.includes(host));
  check(items.length === 1, `exactly one item for ${host} in the ${realVault ? "real agent" : "test"} vault`);
  const itemId = items[0]!.id;
  if (realVault) {
    const token = (
      await runCommand("security", ["find-generic-password", "-a", "dabot", "-s", "op-agent-token", "-w"])
    ).trim();
    const saved = JSON.parse(
      await runCommand("op", ["item", "get", itemId, "--vault", "agent", "--format", "json", "--reveal"], token),
    ) as {
      tags?: string[];
      category: string;
      urls?: { href: string }[];
      fields?: { type: string; purpose?: string; value?: string }[];
    };
    const pw = saved.fields?.find((f) => f.purpose === "PASSWORD");
    const otp = saved.fields?.find((f) => f.type === "OTP");
    console.log(
      "1Password item:",
      JSON.stringify({
        id: itemId,
        category: saved.category,
        tags: saved.tags,
        urls: saved.urls?.map((u) => u.href),
        passwordField: pw ? { type: pw.type, matchesTyped: pw.value === password } : null,
        otpField: otp ? { type: otp.type, present: Boolean(otp.value) } : null,
      }),
    );
    check(saved.tags?.includes("chitti"), "item is tagged chitti");
    check(
      JSON.stringify(saved.urls?.map((u) => u.href)) === JSON.stringify([`https://${host}`]),
      "item website is the exact host",
    );
    check(pw?.type === "CONCEALED" && pw.value === password, "item has the password field with the typed password");
    check(otp?.type === "OTP" && Boolean(otp.value), "item has the authenticator field");
  }
  const again = await vault.save(host, { username, password, authenticator });
  check(
    !again.created && again.id === itemId,
    "a second save re-lists without cache and reuses the item, no second write",
  );

  await page.waitForTimeout(300);
  const smsWait = signIn("school");
  await page.getByRole("form", { name: /Code for/ }).waitFor();
  await themed("sms-card");
  check((await page.getByPlaceholder("6-digit code").getAttribute("type")) === "password", "code input is masked");
  await page.getByPlaceholder("6-digit code").fill(sms);
  await page.getByRole("button", { name: "Enter", exact: true }).click();
  const smsResult = await smsWait;
  console.log("school sign_in (SMS) returned:", smsResult);
  check(smsResult.includes("typed:") && !smsResult.includes(sms), "SMS card resumes the bot with 'typed'");
  check(smsResult.includes("requests a verification code"), "the next authenticator challenge is detected");
  await Bun.sleep(300);
  check(seen.sms, "the test site got the right SMS code");

  const totpResult = await signIn("school");
  console.log("school sign_in (authenticator) returned:", totpResult);
  check(totpResult.includes("typed:"), "authenticator step typed with no card");
  await Bun.sleep(300);
  check(seen.totp, `the test site accepted the ${realVault ? "1Password" : "test vault"} TOTP code`);

  await inboxChrome.open(site);
  await Bun.sleep(300);
  await page.goto(`http://127.0.0.1:${port}/b/inbox`);
  const other = signIn("inbox", host, "I want to check a receipt on this test site.");
  await page.getByRole("button", { name: "Once", exact: true }).waitFor();
  await themed("allow-card");
  await page.getByRole("button", { name: "Once", exact: true }).click();
  const otherResult = await other;
  console.log("inbox sign_in returned:", otherResult);
  check(otherResult.includes("typed:") && !otherResult.includes(password), "inbox reused the saved login after Once");
  await Bun.sleep(300);
  check(loginsSeen() === 2, "the test site got the saved login typed by Chitti for inbox");

  await navigate("/phone");
  await page.goto(`http://127.0.0.1:${port}/b/school`);
  const phone = signIn("school", host, 'Microsoft sent a prompt to "Android".');
  await page.getByText("Approve on your phone", { exact: true }).waitFor();
  await themed("phone-card");
  check((await page.locator(".signin-num").textContent()) === "42", "number-match card shows the number");
  await navigate("/done");
  const phoneResult = await phone;
  console.log("school sign_in (phone) returned:", phoneResult);
  check(phoneResult.includes("approved"), "phone card cleared itself when the page moved on");
  check(phoneResult.includes("verify the signed-in account"), "a closed phone prompt does not prove approval");
  await navigate("/phone");
  const interrupted = signIn("school");
  await page.getByText("Approve on your phone", { exact: true }).waitFor();
  await navigate("/");
  check((await interrupted).includes("returned to sign-in"), "a return to login is reported without claiming approval");
  await navigate("/done");

  const extra = await chrome.open(`${site}/username`);
  await Bun.sleep(300);
  const ambiguous = await signIn("school");
  check(ambiguous.includes("Several tabs"), "multiple sign-in tabs require a specific destination");
  const requestPinned = signIn("school", host, undefined, extra.id);
  const once = page.getByRole("button", { name: "Once", exact: true });
  await once.waitFor({ timeout: 8000 });
  check(
    (await chrome.pages()).some((p) => p.id === extra.id && p.url === `${site}/username`),
    "the new tab waits for permission despite a previously saved login",
  );
  await once.click();
  const pinned = await requestPinned;
  check(
    pinned.includes("password step is ready"),
    "an exact tab ID reaches the selected sign-in without disclosing its address",
  );
  check(
    (await chrome.pages()).some((p) => p.id === signInTab && p.url === `${site}/done`),
    "the original tab stays untouched",
  );
  await chrome.close(extra);
  await navigate("/username");
  const secondLogin = signIn("school");
  await once.waitFor({ timeout: 8000 });
  check(await once.isVisible(), "saving a login did not give the original bot permanent access");
  await once.click();
  const step = await secondLogin;
  check(step.includes("password step is ready"), "a form-free username step advances to the password screen");
  const disabled = await signIn("school");
  check(
    JSON.parse(disabled).result.content[0].text.startsWith("failed:") && disabled.includes("button"),
    "a disabled submit button stays disabled and the bot hears that it did not submit",
  );
  check(
    (await chrome.pages()).some((t) => t.url === `${site}/password`),
    "the password form was not submitted",
  );
  await navigate("/unsafe");
  const unsafe = await chrome.connect((await chrome.pages()).find((p) => p.url.startsWith(site))!);
  const refused = await typeCredentials(unsafe, host, { username, password }).then(
    () => false,
    () => true,
  );
  const empty = await unsafe.send<{ result: { value: boolean } }>("Runtime.evaluate", {
    expression: "[...document.querySelectorAll('input')].every(i => i.value === '')",
    returnByValue: true,
  });
  unsafe.close();
  check(refused && empty.result.value, "a form posting to another host is refused and stays empty");

  await navigate("/frame");
  const framed = signIn("school");
  await page
    .getByRole("button", { name: /Take over/ })
    .first()
    .waitFor();
  check(openCard("school")?.kind === "card", "a sign-in inside a frame falls back to the Take over card");
  app.dispatch(crypto.randomUUID(), {
    type: "card.answer",
    botId: "school",
    itemId: openCard("school")!.id,
    answer: { type: "dismissed" },
  });
  await framed;

  const forged = await fetch(`http://127.0.0.1:${port}/api/commands`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      commandId: crypto.randomUUID(),
      command: { type: "card.answer", botId: "school", itemId: "x", answer: { type: "secret", result: "saved" } },
    }),
  }).then((r) => r.json() as Promise<{ ok: boolean; error?: string }>);
  check(
    forged.error === "A sign-in card is answered through its private form.",
    "a client cannot answer a sign-in card with 'saved'",
  );

  if (!realVault) {
    const personal = "personal@chitti.test";
    memory.logins.unshift({
      id: "private-fixture",
      title: "Personal",
      username: personal,
      url: site,
      password: randomBytes(16).toString("hex"),
    });
    await vault.list(true);
    await navigate("/");
    const choose = signIn("school", host, "Check my course schedule.");
    const use = page.getByRole("button", { name: "Use once", exact: true });
    await use.waitFor({ timeout: 5000 });
    check(await use.isDisabled(), "the picker starts without a selection");
    await themed("choose-login");
    const choiceCard = openCard("school")!;
    await page.getByRole("radio", { name: new RegExp(username) }).check();
    await use.click();
    const outcome = await choose;
    check(outcome.includes("typed:") && loginsSeen() === 3, "the selected account reached the site");
    const closed = await page.request.get(`http://127.0.0.1:${port}/api/sign-in/choices?card=${choiceCard.id}`);
    check(
      closed.headers()["cache-control"]?.includes("no-store") && (await closed.json()).length === 0,
      "closed choices cannot be retrieved",
    );
    const recorded = outcome + JSON.stringify(app.log.since(0));
    check(
      ![personal, username, "private-fixture"].some((v) => recorded.includes(v)),
      "account labels stay out of the transcript and events",
    );
    memory.logins.shift();
    await vault.list(true);
    await page.goto(`http://127.0.0.1:${port}/b/inbox`);
    const code = signIn("inbox");
    const codeForm = page.getByRole("form", { name: /Code for/ });
    await codeForm.getByRole("button", { name: "Not now" }).click({ timeout: 5000 });
    check((await code).includes("closed the sign-in card"), "Not now dismisses the private challenge");
    const retry = await signIn("inbox", host, "Check a different receipt.");
    check(
      retry.includes("Login permission declined.") && !openCard("inbox"),
      "a retry cannot replace a declined request",
    );
  }
  const events = JSON.stringify(app.log.since(0));
  check(![password, sms, authenticator].some((s) => events.includes(s)), "event log holds no password, code or key");

  if (hold) {
    const androidHost = `android${String(Date.now()).slice(-6)}.localhost`;
    await inboxChrome.open(`http://${androidHost}:${fixture.port}`);
    const pendingLogin = signIn("inbox", androidHost);
    await navigate("/sms-page");
    const pendingCode = signIn("school");
    const choiceHost = `picker${String(Date.now()).slice(-6)}.localhost`;
    const choiceSite = `http://${choiceHost}:${fixture.port}`;
    const pickerChrome = await app.browsers.chromeFor("study");
    await pickerChrome.open(choiceSite);
    memory.logins.push(
      { id: "study", title: "Course account", username, url: choiceSite, password },
      {
        id: "personal",
        title: "Personal",
        username: "personal@chitti.test",
        url: choiceSite,
        password: randomBytes(16).toString("hex"),
      },
    );
    await vault.list(true);
    const pendingChoice = signIn("study", choiceHost, "Check my course schedule.");
    console.log(
      `hold: proof server PID ${process.pid} on http://127.0.0.1:${port}; inbox has a login card, school a code card, study a login picker. SIGTERM to stop.`,
    );
    await new Promise<void>((done) => {
      process.once("SIGTERM", done);
      process.once("SIGINT", done);
    });
    for (const botId of ["inbox", "school", "study"]) {
      const left = openCard(botId);
      if (left)
        app.dispatch(crypto.randomUUID(), {
          type: "card.answer",
          botId,
          itemId: left.id,
          answer: { type: "dismissed" },
        });
    }
    await pendingChoice.catch(() => "closed");
    await pendingCode.catch(() => "closed");
    await pendingLogin.catch(() => "closed");
  }
  console.log(`password scan: rg -a -c -F <runtime password> ${resolve(process.env.CHITTI_HOME)} ${evidence}`);
  const scan = Bun.spawn(["rg", "-a", "-c", "-F", "-e", password, resolve(process.env.CHITTI_HOME), evidence], {
    stdout: "pipe",
  });
  const hits = await new Response(scan.stdout).text();
  check(
    (await scan.exited) === 1 && hits === "",
    "rg finds the test password 0 times in dev data, SQLite and evidence",
  );
} catch (error) {
  console.error(
    String(error).replaceAll(password, "[password]").replaceAll(sms, "[code]").replaceAll(authenticator, "[key]"),
  );
  process.exitCode = 1;
} finally {
  if (realVault && created) {
    const token = (
      await runCommand("security", ["find-generic-password", "-a", "dabot", "-s", "op-agent-token", "-w"])
    ).trim();
    await runCommand("op", ["item", "delete", created, "--vault", "agent"], token);
    const gone = !(await vault.list(true)).some((i) => i.id === created);
    check(gone, `deleted the throwaway 1Password item ${created}`);
  }
  await browser.close();
  fixture.stop();
  server.stop(true);
  await app.close();
}
