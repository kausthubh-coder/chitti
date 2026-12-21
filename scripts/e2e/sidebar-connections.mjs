import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, firefox } from "playwright-core";
import { readEnv, root } from "../checkout.mjs";

const port = process.env.PORT_WEB ?? readEnv().PORT_WEB;
const base = process.argv[2] ?? `http://127.0.0.1:${port}`;
assert.ok(["127.0.0.1", "localhost"].includes(new URL(base).hostname));
assert.equal(new URL(base).port, port);
assert.notEqual(port, "4870");
const out = join(root, ".agents", "reports", "sidebar-connections");
mkdirSync(out, { recursive: true });
const button = (scope, name) => scope.getByRole("button", { name, exact: typeof name === "string" });
const focused = (locator) => locator.evaluate((el) => el === document.activeElement);
const provider = `${base}/fixture/sign-in`;

async function shot(page, name) {
  await page.evaluate(() => document.fonts.ready);
  const overflow = await page.evaluate(() =>
    [
      ...document.querySelectorAll(
        ".scroll, .page, .panel, .prrow, .pr, .healthline, .addsheet, .signin-foot, [role=tooltip]",
      ),
    ]
      .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 1)
      .map((el) => el.className),
  );
  assert.deepEqual(overflow, [], `${name} overflows`);
  await page.screenshot({ path: join(out, `${name}.png`), animations: "disabled" });
}

async function sidebar(page, name) {
  const side = page.getByRole("complementary", { name: "Bots" });
  const bots = side.locator("button.bot");
  await bots.nth(5).waitFor();
  const order = await bots.locator(".nm b").allTextContents();
  assert.deepEqual(order.toSorted(), ["cto", "errands", "inbox", "infra", "research", "school"]);
  const alerts = await bots
    .filter({ has: page.locator(".tm.need") })
    .locator(".nm b")
    .allTextContents();
  assert.ok(alerts.includes("school") && alerts.includes("infra"));
  assert.deepEqual(order.slice(0, alerts.length), alerts);
  const today = button(side, /^Today/);
  const count = await today.locator(".count").textContent();
  await today.focus();
  await page.keyboard.press("Tab");
  assert.ok(await focused(bots.first()));
  for (const [key, index] of [
    ["ArrowUp", 0],
    ["ArrowDown", 1],
    ["ArrowUp", 0],
    ["End", 5],
    ["ArrowDown", 5],
    ["Home", 0],
    ["Control+ArrowDown", 0],
    ["Shift+End", 0],
    ["ArrowDown", 1],
  ]) {
    await page.keyboard.press(key);
    assert.ok(await focused(bots.nth(index)), `${key} should focus ${order[index]}`);
    assert.equal(page.url(), `${base}/connections`);
  }
  assert.equal(await today.locator(".count").textContent(), count);
  assert.deepEqual(await bots.locator(".nm b").allTextContents(), order);
  await shot(page, `${name}-keyboard`);
  await page.keyboard.press("Enter");
  await page.waitForURL(`${base}/b/${order[1]}`);
  const composer = page.getByLabel(`Message ${order[1]}`, { exact: true });
  await composer.focus();
  await page.keyboard.press("Home");
  assert.ok(await focused(composer));
  await bots.last().focus();
  await page.keyboard.press("Space");
  await page.waitForURL(`${base}/b/${order.at(-1)}`);
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 1024, height: 420 });
  await bots.last().focus();
  for (let index = 0; index < order.length; index++) {
    await page.keyboard.press(index === 0 ? "Home" : "ArrowDown");
    const visible = await bots.nth(index).evaluate((bot) => {
      const list = bot.parentElement.getBoundingClientRect();
      const row = bot.getBoundingClientRect();
      return bot === document.activeElement && row.top >= list.top && row.bottom <= list.bottom;
    });
    assert.ok(visible, `${order[index]} should be fully visible within the scrolling list`);
  }
  await page.setViewportSize(viewport);
  console.log("ok", name, "sidebar order, alerts, boundaries, modifiers, Enter, Space, composer and short windows");
}

function app(key, name, accounts) {
  return { key, name, accounts, featured: true };
}

async function grants(page) {
  return page.evaluate(async () => {
    const { bots } = await fetch("/api/state").then((res) => res.json());
    return Object.fromEntries(Object.entries(bots).map(([id, { bot }]) => [id, bot.apps]));
  });
}

async function holdSignIn(context, launch) {
  const held = Promise.withResolvers();
  await context.route("**/api/connections/accounts", (route) => held.resolve(route), { times: 1 });
  const timer = setTimeout(() => held.reject(new Error("Sign-in request never arrived")), 6000);
  try {
    const [popup, request] = await Promise.all([context.waitForEvent("page"), held.promise, launch.click()]);
    return { popup, request };
  } finally {
    clearTimeout(timer);
  }
}

async function connections(browser, width, theme) {
  const phone = width === 390;
  const name = `${browser.browserType().name()}-${width}-${theme}`;
  const context = await browser.newContext({
    viewport: { width, height: phone ? 844 : 900 },
    hasTouch: phone,
    colorScheme: theme,
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  const errors = [];
  const account = {
    name: "school-projects-research",
    identity: "faculty-and-research-group-assistant@example.test",
    health: "signin",
    problem: "Google signed Chitti out.",
    checkedAt: null,
  };
  const main = {
    ...account,
    name: "main",
    identity: "Lab account",
    health: "failing",
    problem: "Service unavailable.",
  };
  const notes = app("notion", "Notion", []);
  const starts = [];
  const long = {
    ...main,
    name: `account-${"a".repeat(120)}`,
    identity: `accounts-${"x".repeat(96)}@example.test`,
    health: "working",
    problem: null,
  };
  const view = {
    apps: [
      app("gmail", "Gmail", [account]),
      app("posthog", "PostHog", [main]),
      notes,
      app("drive", "Google Drive", [long]),
    ],
    accountsError: null,
    kriyan: { connected: false },
    logins: [],
    onePassword: { state: "connected", problem: null, vaults: [] },
  };
  let changed;
  await context.routeWebSocket("**/ws", (ws) => {
    ws.connectToServer();
    changed = () => ws.send(JSON.stringify({ type: "changed", views: ["connections"] }));
  });
  await context.addInitScript((scheme) => localStorage.setItem("chitti-theme", scheme), theme);
  await context.route("**/*", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== base || request.method() === "DELETE") {
      errors.push("Unexpected external request or account deletion");
      return route.abort();
    }
    if (url.pathname === "/api/connections") return route.fulfill({ json: view });
    if (url.pathname === "/api/connections/accounts" || url.pathname === "/api/kriyan/connect") {
      starts.push({ path: url.pathname, body: request.postDataJSON() });
      return route.fulfill({ json: { url: provider } });
    }
    if (url.pathname === "/fixture/sign-in") return route.fulfill({ body: "Local fixture" });
    if (url.pathname.startsWith("/api/connections/")) {
      errors.push("Unexpected connection request");
      return route.abort();
    }
    return route.continue();
  });
  const page = await context.newPage();
  context.setDefaultTimeout(6000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${base}/connections`);
  if (!phone) {
    await sidebar(page, name);
    await page.goto(`${base}/connections`);
  } else assert.equal(await page.locator(".side").count(), 0);
  const before = await grants(page);
  assert.ok(before.school.includes("gmail") && before.research.includes("notion"));
  const gmail = page.locator(".acct").filter({ hasText: "Gmail · school-projects-research" });
  const row = button(gmail, /Gmail/);
  await row.waitFor();
  if (!phone) {
    const tip = page.getByRole("tooltip");
    await row.hover();
    await tip.waitFor();
    assert.equal(
      (await tip.allInnerTexts())[0],
      `Gmail · ${account.name}\n${account.identity}\nNeeds sign-in · not checked yet\n${account.problem}`,
    );
    await page.mouse.move(0, 0);
    await tip.waitFor({ state: "hidden" });
    const posthog = button(page, /PostHog/);
    await posthog.focus();
    await tip.waitFor();
    assert.equal(await posthog.getAttribute("aria-describedby"), await tip.getAttribute("id"));
    assert.equal(
      (await tip.allInnerTexts())[0],
      "PostHog · main\nLab account\nFailing · not checked yet\nService unavailable.",
    );
    await shot(page, `${name}-focus`);
    await page.keyboard.press("Enter");
    await tip.waitFor({ state: "hidden" });
    await page.locator(".healthline").getByText(main.problem, { exact: true }).waitFor();
    assert.ok(await focused(posthog));
    await page.keyboard.press("Space");
    await tip.waitFor();
    await page.keyboard.press("Escape");
    await tip.waitFor({ state: "hidden" });
  } else {
    await row.tap();
    await gmail.locator(".healthline").getByText(account.identity, { exact: true }).waitFor();
    assert.equal(await page.getByRole("tooltip").count(), 0);
    await shot(page, `${name}-detail`);
    await row.tap();
  }
  const drive = button(page, /Google Drive · account-/);
  if (!phone) {
    await drive.hover();
    const tip = page.getByRole("tooltip");
    await tip.getByText(long.identity, { exact: true }).waitFor();
    await tip.getByText(`Google Drive · ${long.name}`, { exact: true }).waitFor();
    await shot(page, `${name}-long-hover`);
    await page.mouse.move(0, 0);
    await tip.waitFor({ state: "hidden" });
  }
  await drive.click();
  await page.locator(".healthline").getByText(long.identity, { exact: true }).waitFor();
  await shot(page, `${name}-long-detail`);
  await drive.click();
  const reconnect = button(gmail, "Reconnect");
  const opening = await holdSignIn(context, reconnect);
  assert.deepEqual(opening.request.request().postDataJSON(), { app: "gmail", name: account.name, reconnect: true });
  const dismissed = opening.popup.waitForEvent("close");
  const aborted = page.waitForEvent("requestfailed", (request) => request === opening.request.request());
  await button(gmail, "Cancel").click();
  await dismissed;
  const tab = context.waitForEvent("page");
  await reconnect.click();
  const signIn = await tab;
  await signIn.waitForURL(provider);
  await opening.request.fulfill({ json: { error: "Old request failed." } });
  await aborted;
  assert.equal(await signIn.evaluate(() => window.opener), null);
  await gmail.getByText(/Finish signing in/).waitFor();
  assert.equal(await gmail.getByRole("alert").count(), 0);
  await shot(page, `${name}-reconnect`);
  await button(gmail, "Cancel").click();
  await reconnect.waitFor();
  assert.equal(await gmail.getByText(/Finish signing in/).count(), 0);
  assert.equal(signIn.isClosed(), false);
  await signIn.close();
  const add = button(page, /Add a connection/);
  const sheet = page.getByRole("dialog");
  await add.click();
  await button(sheet, /^Notion/).click();
  const alias = sheet.getByRole("textbox", { name: /Account name/ });
  await sheet.getByText("Composio stores the sign-in.", { exact: true }).waitFor();
  assert.equal(await sheet.getByLabel(/token/i).count(), 0);
  await alias.fill("projects");
  const launch = button(sheet, "Sign in to Notion");
  const waiting = context.waitForEvent("page");
  await launch.click();
  const other = await waiting;
  await other.waitForURL(provider);
  await sheet.getByText(/Any access you granted stays in place/).waitFor();
  await shot(page, `${name}-waiting`);
  const reopen = context.waitForEvent("page");
  await sheet.getByRole("link", { name: "Open sign-in again" }).click();
  const reopened = await reopen;
  await reopened.waitForURL(provider);
  assert.equal(await reopened.evaluate(() => window.opener), null);
  await reopened.close();
  await button(sheet, "Back").click();
  assert.equal(await alias.inputValue(), "projects");
  await other.close();
  const retry = context.waitForEvent("page");
  await launch.click();
  const pending = await retry;
  await pending.waitForURL(provider);
  assert.deepEqual(starts, [
    { path: "/api/connections/accounts", body: { app: "gmail", name: account.name, reconnect: true } },
    { path: "/api/connections/accounts", body: { app: "notion", name: "projects" } },
  ]);
  await button(sheet, "Cancel").click();
  await sheet.waitFor({ state: "detached" });
  assert.ok(await focused(add));
  assert.equal(pending.isClosed(), false);
  notes.accounts.push({ ...main, name: "projects", health: "working", problem: null });
  changed();
  await button(page, /Notion · projects/).waitFor();
  assert.equal(await sheet.count(), 0);
  assert.deepEqual(await grants(page), before);
  await pending.close();
  console.log(
    "ok",
    name,
    "account details, Cancel before and after tab navigation, retry and late provider completion",
  );

  if (!phone) {
    for (const action of ["Back", "Cancel", "Escape", "Close", "Scrim"]) {
      await add.click();
      await button(sheet, /^Gmail/).click();
      await alias.fill("second");
      const { popup, request } = await holdSignIn(context, button(sheet, "Sign in to Gmail"));
      const closed = popup.waitForEvent("close");
      const failure = page.waitForEvent("requestfailed", (req) => req === request.request());
      assert.ok(await focused(button(sheet, "Cancel")));
      assert.equal(await alias.getAttribute("readonly"), "");
      if (action === "Back" || action === "Close") await button(sheet, action).click();
      else if (action === "Scrim") await page.locator(".scrim").click({ position: { x: 4, y: 4 } });
      else await page.keyboard.press(action === "Cancel" ? "Enter" : action);
      await closed;
      await request.fulfill({ json: { url: provider } });
      await failure;
      assert.equal(context.pages().length, 1);
      if (action === "Back") {
        await sheet.getByRole("textbox", { name: /Search apps/ }).waitFor();
        await page.keyboard.press("Escape");
      }
      await sheet.waitFor({ state: "detached" });
      assert.ok(await focused(add));
    }
    const count = starts.length;
    await page.evaluate(() => {
      const open = window.open;
      window.open = () => {
        window.open = open;
        return null;
      };
    });
    await reconnect.click();
    await gmail
      .getByRole("alert")
      .filter({ hasText: /Allow pop-ups/ })
      .waitFor();
    assert.equal(starts.length, count);
    const early = await holdSignIn(context, reconnect);
    await early.popup.close();
    await early.request.fulfill({ json: { url: provider } });
    const reopenLink = gmail.getByRole("link", { name: "Open sign-in again" });
    await reopenLink.waitFor();
    assert.equal(context.pages().length, 1);
    const [recovered] = await Promise.all([context.waitForEvent("page"), reopenLink.click()]);
    await recovered.waitForURL(provider);
    assert.equal(starts.length, count);
    await button(gmail, "Cancel").click();
    await recovered.close();
    const attempt = context.waitForEvent("page");
    await reconnect.click();
    const done = await attempt;
    await done.waitForURL(provider);
    await gmail.getByText(/Finish signing in/).waitFor();
    Object.assign(account, { health: "working", problem: null, checkedAt: Date.now() });
    changed();
    await gmail.getByText("Working", { exact: true }).waitFor();
    await done.close();
    assert.equal(await gmail.getByText(/Finish signing in/).count(), 0);
    Object.assign(account, { health: "signin", problem: "Permission expired." });
    changed();
    await reconnect.waitFor();
    await row.hover();
    const tip = page.getByRole("tooltip");
    await tip.waitFor();
    assert.match((await tip.allInnerTexts())[0], /Needs sign-in · checked just now\nPermission expired\.$/);
    await shot(page, `${name}-hover`);
    console.log(
      "ok",
      name,
      "Back and Cancel close blank tabs, restore focus and ignore stale sign-in and health updates",
    );
  }
  const kriyan = page.locator(".acct").filter({ hasText: "Kriyan" });
  const plannerTab = context.waitForEvent("page");
  await button(kriyan, "Connect").click();
  const planner = await plannerTab;
  await planner.waitForURL(provider);
  assert.deepEqual(starts.at(-1), { path: "/api/kriyan/connect", body: {} });
  await button(kriyan, "Cancel").click();
  await button(kriyan, "Connect").waitFor();
  assert.equal(planner.isClosed(), false);
  view.kriyan.connected = true;
  changed();
  await kriyan.getByText("Working", { exact: true }).waitFor();
  assert.equal(await kriyan.getByRole("status").count(), 0);
  await planner.close();
  assert.deepEqual(await grants(page), before);
  assert.deepEqual(errors, []);
  await context.close();
}

for (const engine of [chromium, firefox]) {
  const browser = await engine.launch(engine === chromium ? { channel: "chrome" } : {});
  try {
    for (const theme of ["light", "dark"]) {
      for (const width of [1440, 390]) await connections(browser, width, theme);
    }
  } finally {
    await browser.close();
  }
}
