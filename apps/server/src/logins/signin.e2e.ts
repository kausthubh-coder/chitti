import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChatItemOf } from "@chitti/core/protocol";
import { createCards } from "../cards/cards.ts";
import { decide } from "../commands/commands.logic.ts";
import { openEventLog } from "../events/eventLog.ts";
import { createLeases } from "../leases/leases.ts";
import { chittiChrome } from "./chittiChrome.ts";
import { fakeOp } from "./fakeOp.ts";
import { loginTools } from "./loginTools.ts";
import { passkeyStore } from "./passkeys.ts";
import { startSignInSite } from "./signInFixture.ts";
import { onePassword } from "./vault.ts";

const dir = mkdtempSync(join(tmpdir(), "chitti-signin-e2e-"));
const email = "test@chitti.test";
const password = `pw-${crypto.randomUUID()}`;
const totp = "JBSWY3DPEHPK3PXP";
const site = startSignInSite({ email, password, totp });
const chrome = chittiChrome({ profileDir: join(dir, "chrome"), headless: true });
const log = openEventLog(join(dir, "events.sqlite"));
const newId = () => crypto.randomUUID();
for (const id of ["school", "inbox"])
  log.append(...decide(log.state(), { type: "bot.create", id, about: "", apps: [] }, Date.now(), newId));
const op = fakeOp([{ id: "test-login", title: "Test site", url: site.url, username: email, password, totp }]);
const { tools } = loginTools({
  leases: createLeases(log),
  chromeFor: async () => chrome,
  vault: onePassword("agent", op.command),
  passkeys: passkeyStore(join(dir, "passkeys.enc"), async () => Buffer.alloc(32, 7)),
  log,
  cards: createCards(log, newId, 60_000),
});
const signIn = tools[0]!;
log.append({ type: "rule.set", app: "login:test-login", group: "read", botId: "school", action: "allow" });

let failed = 0;
function check(ok: unknown, label: string) {
  console.log(`${ok ? "ok" : "FAILED"}: ${label}`);
  if (!ok) failed++;
}

const tab = await chrome.open("about:blank");
async function go(url: string) {
  const cdp = await chrome.connect(tab);
  await cdp.send("Page.navigate", { url });
  cdp.close();
  for (let n = 0; n < 60 && (await chrome.pages()).find((p) => p.id === tab.id)?.url !== url; n++) await Bun.sleep(50);
  await Bun.sleep(300);
}
async function pageText() {
  const target = (await chrome.pages()).find((p) => p.id === tab.id)!;
  return { url: target.url, text: await chrome.textOf(target) };
}
async function frameText() {
  const cdp = await chrome.connect(tab);
  try {
    const { result } = await cdp.send<{ result: { value: string } }>("Runtime.evaluate", {
      expression: "document.querySelector('iframe')?.contentDocument?.body?.innerText ?? ''",
      returnByValue: true,
    });
    return result.value;
  } finally {
    cdp.close();
  }
}
const run = (botId: string, host: string, reason = "Open the course page.") =>
  signIn.run({ site: host, reason, tabId: tab.id }, { botId, signal: new AbortController().signal });
const openCard = async (botId: string) => {
  for (let n = 0; n < 200; n++) {
    const card = log
      .state()
      .bots[botId]!.items.findLast((i): i is ChatItemOf<"card"> => i.kind === "card" && !i.answer);
    if (card) return card;
    await Bun.sleep(50);
  }
  throw new Error("no card");
};
const command = (body: Parameters<typeof decide>[1]) =>
  log.commit(newId(), (state) => decide(state, body, Date.now(), newId));

try {
  const host = new URL(site.url).hostname;

  await go(`${site.url}/login`);
  const plain = await run("school", host);
  console.log("two-step:", plain);
  check(
    (await pageText()).text.includes(`Welcome, ${email}`),
    "two-step form: Chitti fills email, then password, and lands on Welcome",
  );
  check(
    plain.includes("form is gone") && !plain.includes(password),
    "the bot hears the form is gone, never the password",
  );

  await go(`${site.url}/welcome`);
  const already = await run("school", host);
  console.log("already:", already);
  check(already.includes("looks signed in"), "a page without sign-in fields reads as already signed in");

  await go(`${site.url}/2fa/login`);
  const twoFactor = await run("school", host);
  console.log("2fa:", twoFactor);
  check((await pageText()).text.includes("Welcome"), "authenticator step: Chitti types the saved TOTP code");
  check(site.seen.includes("/2fa/login/code code=ok"), "the site accepted the TOTP code");

  await go(`${site.url}/pick`);
  const picked = await run("school", host);
  console.log("picker:", picked);
  check(site.seen.includes("/pick email=ok"), "account picker: Chitti picks the saved account, not the other one");
  check((await pageText()).text.includes("Welcome"), "account picker then password lands on Welcome");

  await go(`${site.url}/script`);
  const scripted = await run("school", host);
  console.log("script:", scripted);
  check(
    (await pageText()).text.includes("Welcome"),
    "a form-less scripted sign-in (Next, then Log in) lands on Welcome",
  );

  await go(`${site.url}/framed`);
  const framed = await run("school", host);
  console.log("framed:", framed);
  check((await frameText()).includes("Welcome"), "a same-site iframe sign-in is filled inside the frame");

  await go(`${site.url}/captcha/login`);
  const captcha = run("school", host, "Download the syllabus.");
  const blocked = await openCard("school");
  console.log("captcha card:", JSON.stringify(blocked.card));
  check(
    blocked.card.type === "blocked" &&
      blocked.card.signIn &&
      blocked.card.target === host &&
      blocked.card.reason.startsWith("Chitti filled the saved login") &&
      blocked.card.goal === "Download the syllabus.",
    "captcha: Chitti fills what it can, then shows one Sign in needed card with the host and goal",
  );
  check(
    site.seen.includes("/captcha/login/password password=ok human=no"),
    "the password went in once; the captcha stopped it",
  );
  check(
    site.seen.filter((line) => line.startsWith("/captcha/login/password")).length === 1,
    "Chitti does not submit the same password step twice",
  );
  command({ type: "screen.take", botId: "school", itemId: blocked.id, screen: "tab" });
  check((await captcha).includes("took over"), "taking over returns the takeover line to the waiting tool");
  const human = await chrome.connect(tab);
  await human.send("Runtime.evaluate", {
    expression: `document.querySelector('[type=password]').value = ${JSON.stringify(password)}; document.querySelector('[name=human]').checked = true; document.querySelector('form').requestSubmit();`,
  });
  human.close();
  await Bun.sleep(800);
  const lease = log.state().leases["browser:school"];
  command({ type: "screen.give", botId: "school", epoch: lease?.epoch, heldMs: 4000, cancel: false });
  const queued = log.state().bots.school!.queue ?? [];
  console.log("resume message:", queued.at(-1)?.text);
  check(
    queued.some(
      (entry) => entry.text === "Kausthubh signed in himself. Look at the page and continue on the same tab.",
    ),
    "Give back tells the bot he signed in himself and to continue on the same tab",
  );
  check((await pageText()).text.includes("Welcome"), "after his takeover the tab shows Welcome");
  log.append({ type: "queue.changed", botId: "school", queue: [] });

  await go(`${site.url}/sms/login`);
  const sms = run("school", host);
  const codeCard = await openCard("school");
  console.log("sms card:", JSON.stringify(codeCard.card));
  check(
    codeCard.card.type === "blocked" && codeCard.card.reason.includes("sent a code to •••-4282"),
    "a code sent elsewhere goes on the card with where it went",
  );
  command({ type: "card.answer", botId: "school", itemId: codeCard.id, answer: { type: "dismissed" } });
  const dismissed = await sms;
  console.log("sms dismissed:", dismissed);
  check(dismissed.includes("closed the sign-in card"), "Not now tells the bot he closed the card");

  await go(`http://localhost:${site.port}/login`);
  const unsaved = run("school", "localhost");
  const noLogin = await openCard("school");
  console.log("no saved login card:", JSON.stringify(noLogin.card));
  check(
    noLogin.card.type === "blocked" &&
      noLogin.card.reason === "Take over and sign in to localhost, then give the tab back.",
    "no saved login for the exact host: the card asks him to take over, with nothing filled",
  );
  command({ type: "card.answer", botId: "school", itemId: noLogin.id, answer: { type: "dismissed" } });
  await unsaved;

  await go(`${site.url}/login`);
  const asking = run("inbox", host);
  const permission = await openCard("inbox");
  check(permission.card.type === "login-permission", "another bot gets the login permission card first");
  command({
    type: "card.answer",
    botId: "inbox",
    itemId: permission.id,
    answer: { type: "login-permission", decision: "once" },
  });
  const allowed = await asking;
  console.log("inbox once:", allowed);
  check((await pageText()).text.includes("Welcome"), "after Once, Chitti fills the login for the other bot");

  log.close();
  const leaked = readdirSync(dir)
    .filter((name) => name.startsWith("events"))
    .some((name) => readFileSync(join(dir, name)).includes(password));
  check(!leaked, "the password is nowhere in the event log files");
} catch (error) {
  console.error(String(error).replaceAll(password, "[password]"));
  failed++;
} finally {
  await chrome.quit();
  site.stop();
  rmSync(dir, { recursive: true, force: true });
}
console.log(failed ? `${failed} checks failed` : "all checks passed");
process.exit(failed ? 1 : 0);
