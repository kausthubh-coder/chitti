import { chromium } from "playwright-core";

const web = process.argv[2];
const out = ".agents/reports/passwords";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const ok = (m) => console.log("ok", m);
const api = async (path) => (await fetch(`${web}${path}`)).json();
const fail = (m) => {
  throw new Error(m);
};

for (const theme of ["light", "dark"])
  for (const [w, h] of [
    [1440, 900],
    [390, 844],
  ]) {
    const c = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: theme });
    await c.addInitScript((v) => localStorage.setItem("chitti-theme", v), theme);
    const p = await c.newPage();
    await p.goto(`${web}/passwords`);
    await p.getByText("discord.com").first().waitFor();
    await p.locator(".panel .acct").filter({ hasText: "account.live.com" }).first().getByRole("button").first().click();
    await p.screenshot({ path: `${out}/${w}-${theme}.png` });
    const signedIn = p.locator(".sec").filter({ has: p.getByRole("heading", { name: /Signed in/ }) });
    await signedIn.locator(".acct").filter({ hasText: "google.com" }).getByRole("button").first().click();
    await signedIn.scrollIntoViewIfNeeded();
    await p.screenshot({ path: `${out}/${w}-${theme}-signed-in.png`, fullPage: w === 390 });
    if (w === 390) {
      await p.getByRole("button", { name: /Add a login/ }).click();
      await p.getByRole("form", { name: "Add a login" }).waitFor();
      await p.waitForTimeout(800);
      await p.screenshot({ path: `${out}/${w}-${theme}-add.png` });
    }
    await c.close();
  }
ok("screenshots at 390 and 1440, light and dark");

const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
await context.addInitScript(() => localStorage.setItem("chitti-theme", "dark"));
const page = await context.newPage();
await page.goto(`${web}/passwords`);
await page.getByText("discord.com").first().waitFor();
const search = page.getByRole("searchbox", { name: "Search passwords" });

const onePassword = page.locator(".acct").filter({ hasText: "1Password" }).first();
await onePassword.getByText("Connected · 2 vaults · 6 logins").waitFor();
await onePassword.getByRole("button", { name: /1Password/ }).click();
await onePassword.getByText("school", { exact: true }).waitFor();
await page.screenshot({ path: `${out}/1440-dark-1password.png` });
await onePassword.getByRole("button", { name: "Disconnect" }).click();
await onePassword.getByText("Chitti forgets the token.", { exact: false }).waitFor();
await page.screenshot({ path: `${out}/1440-dark-disconnect.png` });
await onePassword.getByRole("button", { name: "Confirm disconnect" }).click();
await onePassword.getByText("Not connected.", { exact: false }).waitFor();
await page.getByText("Connect 1Password to use your logins.").waitFor();
if (await page.getByRole("button", { name: /Add a login/ }).count()) fail("Add a login without a vault");
ok("Disconnect shows Not connected, no logins and no Add a login");
await onePassword.getByRole("button", { name: "Connect", exact: true }).click();
const connect = page.getByRole("form", { name: "Connect 1Password" });
await connect.getByLabel("Service account token").fill("not a token");
await connect.getByRole("button", { name: "Connect", exact: true }).click();
await connect.getByText("It starts with ops_.", { exact: false }).waitFor();
if ((await connect.getByLabel("Service account token").inputValue()) !== "") fail("token kept");
await page.waitForTimeout(400);
await page.screenshot({ path: `${out}/1440-dark-connect.png` });
const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
await phone.goto(`${web}/passwords`);
await phone.getByRole("button", { name: "Connect", exact: true }).click();
await phone.getByRole("form", { name: "Connect 1Password" }).waitFor();
await phone.waitForTimeout(800);
await phone.screenshot({ path: `${out}/390-light-connect.png` });
await phone.context().close();
await connect.getByLabel("Service account token").fill("ops_lab-token-for-the-fake-vault");
await connect.getByRole("button", { name: "Connect", exact: true }).click();
await onePassword.getByText("Connected · 2 vaults · 6 logins").waitFor();
await page.getByText("discord.com").first().waitFor();
ok("A bad token is refused and cleared; a good one connects and the logins are back");

await search.fill("live");
const loginsSection = page.locator(".sec").filter({ has: page.getByRole("heading", { name: /^Logins/ }) });
const filtered = await loginsSection.locator(".panel .acct b").allTextContents();
if (!filtered.length || filtered.some((h) => !h.includes("live"))) fail(`search: ${filtered}`);
ok(`search "live" shows ${filtered.length} logins: ${[...new Set(filtered)]}`);
await search.fill("zzzz-none");
await page.getByText('No logins match "zzzz-none".').waitFor();
ok("search with no match says so");

await search.fill("discord");
const row = page.locator(".panel .acct").filter({ hasText: "discord.com" }).first();
await row.getByRole("button").first().click();
const rule = page.getByRole("radiogroup", { name: "school signs in to discord.com" });
await rule.getByRole("radio", { name: "Allow" }).click();
await row.getByText("school can use it").waitFor();
const rules = (await api("/api/state")).rules;
const key = Object.keys(rules).find((k) => k.startsWith("school:login:"));
if (rules[key] !== "allow") fail(`rule ${key}=${rules[key]}`);
ok(`Allow for school is saved (${key}) and shows on the row`);
await page.screenshot({ path: `${out}/1440-dark-access.png` });
await rule.getByRole("radio", { name: "Never" }).click();
await row.getByText("Bots ask you first").waitFor();
ok("Never for school takes it off the row");

await search.fill("");
await page.getByRole("button", { name: /Add a login/ }).click();
const sheet = page.getByRole("form", { name: "Add a login" });
await sheet.getByLabel("Website").fill("https://discord.com/login");
await sheet.getByLabel("Email or username").fill("someone");
await sheet.getByLabel("Password", { exact: true }).fill("verify-not-saved");
await page.waitForTimeout(800);
await page.screenshot({ path: `${out}/1440-dark-add.png` });
await sheet.getByRole("button", { name: "Save" }).click();
await sheet.getByRole("alert").waitFor();
console.log("existing host:", await sheet.getByRole("alert").textContent());
if ((await sheet.getByLabel("Password", { exact: true }).inputValue()) !== "") fail("password kept");
ok("password field is cleared after submit");
await sheet.getByLabel("Website").fill("my bank");
await sheet.getByLabel("Email or username").fill("someone");
await sheet.getByLabel("Password", { exact: true }).fill("verify-not-saved");
await sheet.getByRole("button", { name: "Save" }).click();
await page.waitForFunction(() => document.querySelector("[role=alert]")?.textContent?.includes("website's address"));
console.log("bad host:", await sheet.getByRole("alert").textContent());
await page.screenshot({ path: `${out}/1440-dark-add-error.png` });
await page.keyboard.press("Escape");

const signedIn = page.locator(".sec").filter({ has: page.getByRole("heading", { name: /Signed in/ }) });
const google = signedIn.locator(".acct").filter({ hasText: "google.com" });
await google.getByRole("button").first().click();
await page.getByRole("button", { name: "Sign school out of google.com" }).click();
await google.getByText("inbox · ").waitFor();
const googleBots = (await api("/api/sign-ins")).sessions.find((s) => s.site === "google.com").bots.map((b) => b.botId);
if (googleBots.join() !== "inbox") fail(`google.com bots after sign out: ${googleBots}`);
ok("Sign out takes school off google.com and inbox stays");

const passkeys = page.locator(".sec").filter({ has: page.getByRole("heading", { name: /passkeys/ }) });
await passkeys.locator(".acct").filter({ hasText: "github.com" }).getByRole("button").first().click();
await page.screenshot({ path: `${out}/1440-dark-passkey.png` });
await page.getByRole("button", { name: /Remove passkey .* for github.com/ }).click();
await passkeys.getByText("None yet.", { exact: false }).waitFor();
if ((await api("/api/sign-ins")).passkeys.length) fail("passkey still listed");
ok("Remove passkey forgets it");

const kriyan = signedIn.locator(".acct").filter({ hasText: "kriyan.app" });
await kriyan.getByRole("button").first().click();
await page
  .getByRole("radiogroup", { name: /bots sign in to kriyan.app/i })
  .getByRole("radio", { name: "Off" })
  .click();
const offSection = page.locator(".sec").filter({ has: page.getByRole("heading", { name: /Turned off/ }) });
await offSection.getByText("kriyan.app").waitFor();
await kriyan.getByText("Off · school").waitFor();
if ((await api("/api/state")).rules["site:kriyan.app:read"] !== "never") fail("Off rule not saved");
ok("Off saves site:kriyan.app as never and lists it under Turned off");
await offSection.scrollIntoViewIfNeeded();
await page.screenshot({ path: `${out}/1440-dark-off.png` });
await page.getByRole("button", { name: "Turn sign-in back on for kriyan.app" }).click();
await offSection.waitFor({ state: "detached" });
if ((await api("/api/state")).rules["site:kriyan.app:read"] !== "allow") fail("Turn on not saved");
ok("Turn on clears it");

await context.close();
await browser.close();
