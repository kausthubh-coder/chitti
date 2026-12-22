import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChatItemOf } from "@chitti/core/protocol";
import { createCards } from "../cards/cards.ts";
import { decide } from "../commands/commands.logic.ts";
import { openEventLog } from "../events/eventLog.ts";
import { createLeases } from "../leases/leases.ts";
import { chittiChrome } from "./chittiChrome.ts";
import { fakeOp, fakeToken } from "./fakeOp.ts";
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
  vault: onePassword(fakeToken(), op.command),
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
async function codeField() {
  const cdp = await chrome.connect(tab);
  try {
    const { result } = await cdp.send<{
      result: { value: { value: string; hidden: boolean; markedForCodex: boolean } };
    }>("Runtime.evaluate", {
      expression: `(() => {
          const field = document.querySelector("[name=f7]");
          return {
            value: field.value,
            hidden: getComputedStyle(field).webkitTextSecurity === "disc",
            markedForCodex: (field.getAttribute("autocomplete") ?? "").includes("one-time-code"),
          };
        })()`,
      returnByValue: true,
    });
    return result.value;
  } finally {
    cdp.close();
  }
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
type Input = { fields?: Record<string, string>; askHim?: string; reason?: string };
const run = (botId: string, host: string, input: Input = {}) =>
  signIn.run(
    { site: host, reason: "Open the course page.", ...input },
    { botId, signal: new AbortController().signal },
  );
function nominate(listing: string) {
  const controls = [...listing.matchAll(/^(\w+-\d+) (\w+) "(.*)"/gm)].map(([, ref, type, label]) => ({
    ref: ref!,
    type: type!,
    label: label!,
  }));
  const password = controls.find((control) => control.type === "password")?.ref;
  const code = controls.find((control) => control.label === "Code")?.ref;
  const username = controls.find((control) => ["text", "email"].includes(control.type) && control.ref !== code)?.ref;
  const submit = controls.find((control) => control.type === "button")?.ref;
  return Object.fromEntries(
    Object.entries({ username, password, code, submit }).filter((entry): entry is [string, string] => !!entry[1]),
  );
}
async function signInOn(botId: string, host: string, steps = 4) {
  let result = await run(botId, host);
  for (let step = 0; step < steps && result.includes("Fields and buttons:"); step++)
    result = await run(botId, host, { fields: nominate(result) });
  return result;
}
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
  const plain = await signInOn("school", host);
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
  const twoFactor = await signInOn("school", host);
  console.log("2fa:", twoFactor);
  check((await pageText()).text.includes("Welcome"), "authenticator step: Chitti types the saved TOTP code");
  check(site.seen.includes("/2fa/login/code code=ok"), "the site accepted the TOTP code");

  for (const [path, how] of [
    ["/otp", "rejected on the same page"],
    ["/otp-echo", "sent back in a new page"],
  ] as const) {
    await go(`${site.url}${path}`);
    const rejected = await signInOn("school", host, 1);
    const field = await codeField();
    check(rejected.includes("Wrong code") && /^\d{6}$/.test(field.value), `the code is ${how} and still in its field`);
    check(field.hidden && field.markedForCodex, `a code ${how} is hidden, though nothing labels the field as a code`);
  }

  await go(`${site.url}/script`);
  const scripted = await signInOn("school", host);
  console.log("script:", scripted);
  check(
    (await pageText()).text.includes("Welcome"),
    "a form-less scripted sign-in (Next, then Log in) lands on Welcome",
  );

  await go(`${site.url}/framed`);
  const framed = await signInOn("school", host);
  console.log("framed:", framed);
  check((await frameText()).includes("Welcome"), "a same-site iframe sign-in is filled inside the frame");

  const onHost = (name: string, path: string) => `http://${name}:${site.port}${path}`;
  const embed = (name: string, src: string) => onHost(name, `/embed?src=${encodeURIComponent(src)}`);
  op.logins.push({
    id: "campus-login",
    title: "Campus",
    url: onHost("campus.localhost", "/"),
    username: email,
    password,
  });
  log.append({ type: "rule.set", app: "login:campus-login", group: "read", botId: "school", action: "allow" });

  await go(onHost("login.campus.localhost", "/plain"));
  const subdomain = await signInOn("school", "login.campus.localhost");
  console.log("subdomain, unnamed fields:", subdomain);
  check(
    site.seen.includes('/plain by post ok, query ""'),
    "a subdomain page with unnamed fields and a form with no method is filled, and the password stays out of the address",
  );

  await go(embed("campus.localhost", onHost("login.campus.localhost", "/login")));
  const sibling = await signInOn("school", "campus.localhost");
  console.log("frame on a subdomain:", sibling);
  check(sibling.includes("form is gone"), "a login frame on a subdomain is filled");

  await go(embed("courses.localhost", onHost("login.campus.localhost", "/plain")));
  const listed = await run("school", "courses.localhost");
  const crossSite = await signInOn("school", "courses.localhost");
  console.log("frame on another site:", listed, crossSite);
  check(listed.includes("in a frame on login.campus.localhost"), "the bot hears which host a frame is on");
  check(crossSite.includes("form is gone"), "a login frame from another site is filled with that site's login");

  await go(embed("campus.localhost", onHost("fake.localhost", "/login")));
  const typedBefore = site.seen.length;
  const wrongSite = signInOn("school", "campus.localhost");
  const wrongCard = await openCard("school");
  check(
    wrongCard.card.type === "blocked" && site.seen.length === typedBefore,
    "a frame from a site with no saved login gets nothing typed, even inside a page that has one",
  );
  command({ type: "card.answer", botId: "school", itemId: wrongCard.id, answer: { type: "dismissed" } });
  await wrongSite;
  log.append({
    type: "item.added",
    item: { kind: "user", id: newId(), botId: "school", at: Date.now(), text: "Keep going" },
  });

  await go(`${site.url}/captcha/login`);
  const robot = await signInOn("school", host, 2);
  console.log("captcha page:", robot);
  check(robot.includes("not a robot"), "the bot reads that the page wants a captcha");
  const captcha = run("school", host, {
    reason: "Download the syllabus.",
    askHim: "The site wants you to tick its captcha.",
  });
  const blocked = await openCard("school");
  console.log("captcha card:", JSON.stringify(blocked.card));
  check(
    blocked.card.type === "blocked" &&
      blocked.card.signIn &&
      blocked.card.target === host &&
      blocked.card.reason.startsWith("The site wants you to tick its captcha.") &&
      blocked.card.goal === "Download the syllabus.",
    "captcha: one Sign in needed card with the host, the goal and why",
  );
  check(
    site.seen.includes("/captcha/login/password password=ok human=no"),
    "the password went in once; the captcha stopped it",
  );
  check(
    site.seen.filter((line) => line.startsWith("/captcha/login/password")).length === 1,
    "the password was submitted once",
  );
  command({ type: "screen.take", botId: "school", itemId: blocked.id, screen: "tab" });
  const human = await chrome.connect(tab);
  await human.send("Runtime.evaluate", {
    expression: `document.querySelector('[type=password]').value = ${JSON.stringify(password)}; document.querySelector('[name=human]').checked = true; document.querySelector('form').requestSubmit();`,
  });
  human.close();
  await Bun.sleep(800);
  const lease = log.state().leases["browser:school"];
  command({ type: "screen.give", botId: "school", epoch: lease?.epoch, heldMs: 4000, cancel: false });
  check(
    (await captcha) === "Kausthubh signed in himself. Look at the page and continue on the same tab.",
    "the waiting call hears he signed in himself and continues on the same tab",
  );
  check((await pageText()).text.includes("Welcome"), "after his takeover the tab shows Welcome");

  await go(`${site.url}/sms/login`);
  const texted = await signInOn("school", host, 2);
  check(texted.includes("texted a code to •••-4282"), "the bot reads where the code went");
  const sms = run("school", host, { askHim: "The site sent a code to •••-4282." });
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
  const unsaved = signInOn("school", "localhost");
  const noLogin = await openCard("school");
  console.log("no saved login card:", JSON.stringify(noLogin.card));
  check(
    noLogin.card.type === "blocked" &&
      noLogin.card.reason === "Take over and sign in to localhost, then give the tab back.",
    "no saved login for the site: the card asks him to take over, with nothing filled",
  );
  command({ type: "card.answer", botId: "school", itemId: noLogin.id, answer: { type: "dismissed" } });
  await unsaved;

  await go(`${site.url}/login`);
  const asking = signInOn("inbox", host);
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
