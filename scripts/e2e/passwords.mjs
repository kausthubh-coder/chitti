import { chromium } from "playwright-core";

const web = process.argv[2];
const out = ".agents/reports/passwords";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const ok = (m) => console.log("ok", m);

const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
await context.addInitScript(() => localStorage.setItem("chitti-theme", "dark"));
const page = await context.newPage();
await page.goto(`${web}/passwords`);
await page.getByText("discord.com").first().waitFor();
const rows = await page.locator(".panel .acct").count();
console.log("rows:", rows);

await page.getByRole("searchbox", { name: "Search logins" }).fill("live");
const filtered = await page.locator(".panel .acct b").allTextContents();
if (!filtered.length || filtered.some((h) => !h.includes("live"))) throw new Error(`search: ${filtered}`);
ok(`search "live" shows ${filtered.length} rows: ${[...new Set(filtered)]}`);
await page.getByRole("searchbox", { name: "Search logins" }).fill("zzzz-none");
await page.getByText('No logins match "zzzz-none".').waitFor();
ok("search with no match says so");
await page.getByRole("searchbox", { name: "Search logins" }).fill("discord");

const row = page.locator(".panel .acct").filter({ hasText: "discord.com" }).first();
await row.getByRole("button").first().click();
await page.getByRole("button", { name: "Allow: school signs in to discord.com" }).click();
await row.getByText("school can use it").waitFor();
ok("Allow for school shows 'school can use it' on the row");
await page.screenshot({ path: `${out}/1440-dark-access.png` });
const state = await (await fetch(`${web}/api/state`)).json();
const key = Object.keys(state.rules).find((k) => k.startsWith("school:login:"));
console.log("rule in state:", key, state.rules[key]);
await page.getByRole("button", { name: "Never: school signs in to discord.com" }).click();
await row.getByText("Bots ask you first").waitFor();
ok("Never for school takes it off the row");

await page.getByRole("searchbox", { name: "Search logins" }).fill("");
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
if ((await sheet.getByLabel("Password", { exact: true }).inputValue()) !== "") throw new Error("password kept");
ok("password field is cleared after submit");
await sheet.getByLabel("Website").fill("my bank");
await sheet.getByLabel("Email or username").fill("someone");
await sheet.getByLabel("Password", { exact: true }).fill("verify-not-saved");
await sheet.getByRole("button", { name: "Save" }).click();
await page.waitForFunction(() => document.querySelector("[role=alert]")?.textContent?.includes("website's address"));
console.log("bad host:", await sheet.getByRole("alert").textContent());
await page.screenshot({ path: `${out}/1440-dark-add-error.png` });
await page.keyboard.press("Escape");
await context.close();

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
    if (w === 390) {
      await p.getByRole("button", { name: /Add a login/ }).click();
      await p.getByRole("form", { name: "Add a login" }).waitFor();
      await p.waitForTimeout(800);
      await p.screenshot({ path: `${out}/${w}-${theme}-add.png` });
    }
    await c.close();
  }
await browser.close();
