import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChatItemOf } from "@chitti/core/protocol";
import { testPermissions } from "../approvals/testPermissions.ts";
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
  log.append(...decide(log.state(), { type: "bot.create", id, job: "", apps: [] }, Date.now(), newId));
const op = fakeOp([{ id: "test-login", title: "Test site", url: site.url, username: email, password, totp }]);
const cards = createCards(log, newId, 60_000);
const { tools, enter } = loginTools({
  leases: createLeases(log),
  chromeFor: async () => chrome,
  vault: onePassword(fakeToken(), op.command),
  passkeys: passkeyStore(join(dir, "passkeys.enc"), async () => Buffer.alloc(32, 7)),
  log,
  cards,
  permissions: testPermissions(log),
  accounts: null,
  emailedCode: async () => null,
});
const signIn = tools[0]!;
const needYouTool = cards.tools.find((tool) => tool.name === "need_you")!;
const needYou = (reason: string) =>
  needYouTool.run(
    needYouTool.input.parse({ reason, site: new URL(site.url).hostname, why: "Download the syllabus." }),
    {
      botId: "school",
      signal: new AbortController().signal,
    },
  );
log.append({ type: "login.access", botId: "school", login: "test-login", access: "allow" });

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
type Input = { fields?: Record<string, string>; reason?: string; ask_him?: { account: string | null } };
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

  await go(`${site.url}/login`);
  const listedForm = await run("school", `${site.url}/login`);
  const twin = await chrome.open(`${site.url}/login?again`);
  const twinPage = await chrome.connect(twin);
  await twinPage.send("Runtime.evaluate", {
    expression: `document.body.textContent = "Add an email address"; history.replaceState(null, "", "/login")`,
  });
  await twinPage.send("Page.bringToFront");
  twinPage.close();
  await Bun.sleep(300);
  const beside = await run("school", `${site.url}/login`, { fields: nominate(listedForm) });
  console.log("second tab on the same address:", beside);
  check(
    beside.startsWith("Chitti filled the saved login"),
    "the form's own tab is filled while another tab on the same address is in front",
  );
  await chrome.close(twin);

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
  log.append({ type: "login.access", botId: "school", login: "campus-login", access: "allow" });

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
  const wrongSite = await signInOn("school", "campus.localhost");
  check(
    wrongSite.startsWith("No saved login for fake.localhost.") && site.seen.length === typedBefore,
    "a frame from a site with no saved login gets nothing typed, even inside a page that has one",
  );

  await go(`${site.url}/captcha/login`);
  const robot = await signInOn("school", host, 2);
  console.log("captcha page:", robot);
  check(robot.includes("not a robot"), "the bot reads that the page wants a captcha");
  const captcha = needYou("The site wants you to tick its captcha. Take over and sign in.");
  const blocked = await openCard("school");
  check(
    blocked.card.type === "blocked" && blocked.card.target === host && blocked.card.goal === "Download the syllabus.",
    "captcha: one need_you card with the host and the goal",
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
  check((await captcha).startsWith("Kausthubh took over for 4 seconds"), "the waiting call hears that he took over");
  check((await pageText()).text.includes("Welcome"), "after his takeover the tab shows Welcome");

  await go(`${site.url}/sms/login`);
  const texted = await signInOn("school", host, 2);
  check(texted.includes("texted a code to •••-4282"), "the bot reads where the code went");
  await go(`http://localhost:${site.port}/login`);
  const unsaved = await signInOn("school", "localhost");
  check(
    unsaved.startsWith("No saved login for localhost. Call sign_in again with ask_him"),
    "no saved login for the site: nothing is filled and the bot hears to ask him in a private box",
  );

  const local = await chrome.connect(tab);
  await local.send("Runtime.evaluate", {
    expression: `document.querySelector("[name=email]").value = ${JSON.stringify(email)}; document.querySelector("form").requestSubmit();`,
  });
  local.close();
  await Bun.sleep(800);
  const passwordPage = await run("school", "localhost");
  const boxed = run("school", "localhost", { fields: nominate(passwordPage), ask_him: { account: email } });
  const box = await openCard("school");
  check(
    box.card.type === "blocked" && box.card.reason === `localhost wants the password for ${email}.` && box.card.box,
    "the private box names the site and the account",
  );
  check((await enter(box.id, password)).ok, "he types the password in the private box");
  const afterBox = await boxed;
  console.log("private box:", afterBox);
  check((await pageText()).text.includes(`Welcome, ${email}`), "what he typed signs the bot's tab in");
  check(!afterBox.includes(password), "the bot never hears what he typed");

  await go(`${site.url}/otp-said`);
  const codeBoxed = run("school", host, {
    fields: nominate(await run("school", host)),
    ask_him: { account: null },
  });
  await enter((await openCard("school")).id, "551902");
  const said = await codeBoxed;
  console.log("a page that says the code back:", said);
  check((await pageText()).text.includes("551902 is wrong."), "the page says the rejected code back");
  check(said.includes("•••• is wrong.") && !said.includes("551902"), "the bot reads it with the code hidden");

  await go(`${site.url}/login/password`);
  const moved = run("school", host, {
    fields: nominate(await run("school", host)),
    ask_him: { account: email },
  });
  const stale = await openCard("school");
  await go(`http://localhost:${site.port}/login/password`);
  const seenBefore = site.seen.length;
  const late = await enter(stale.id, password);
  check(
    !late.ok && (await moved).startsWith("The page changed") && site.seen.length === seenBefore,
    "the page moved to another host while the box was open: nothing is typed",
  );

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

  await go(`${site.url}/welcome`);
  check((await run("inbox", host)).includes("looks signed in"), "the finished sign-in reads as signed in");

  const accounts = "accounts.localhost";
  op.logins.push({
    id: "accounts-login",
    title: "Accounts",
    url: onHost(accounts, "/"),
    username: email,
    password,
    totp,
  });
  const permissionCards = () =>
    Object.values(log.state().cards).filter(({ botId, card }) => botId === "inbox" && card.type === "login-permission")
      .length;
  const yes = async () => {
    const { id } = await openCard("inbox");
    command({
      type: "card.answer",
      botId: "inbox",
      itemId: id,
      answer: { type: "login-permission", decision: "once" },
    });
  };
  const anotherWay = async () => {
    const cdp = await chrome.connect(tab);
    await cdp.send("Runtime.evaluate", { expression: "document.querySelector('button').click()" });
    cdp.close();
    await Bun.sleep(500);
  };
  for (const [name, base] of [
    [host, "/passkey"],
    [accounts, "/phone"],
  ] as const) {
    const before = permissionCards();
    await go(onHost(name, `${base}/login`));
    const emailStep = signInOn("inbox", name, 1);
    await yes();
    const passkey = await emailStep;
    check(passkey.includes("may still be a step"), `${base}: the passkey page is not taken for signed in`);
    check((await run("inbox", name)).includes("may still be a step"), `${base}: nor when the bot looks again`);
    await anotherWay();
    const passwordStep = await signInOn("inbox", name, 1);
    if (base === "/phone") {
      check(passwordStep.includes("may still be a step"), "/phone: the check-your-phone page is still a step");
      await anotherWay();
      await signInOn("inbox", name, 1);
    }
    check((await pageText()).text.includes("Welcome"), `${base}: the sign-in lands on Welcome`);
    check(permissionCards() === before + 1, `${base}: he was asked once`);
    await go(onHost(name, `${base}/login`));
    const next = signInOn("inbox", name, 1);
    await yes();
    await next;
    check(permissionCards() === before + 2, `${base}: the next sign-in asks him again`);
  }

  log.close();
  const leaked = readdirSync(dir)
    .filter((name) => name.startsWith("events"))
    .some((name) => [password, "551902"].some((secret) => readFileSync(join(dir, name)).includes(secret)));
  check(!leaked, "no password or code he typed is in the event log files");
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
