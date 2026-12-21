import assert from "node:assert/strict";
import { checkChat } from "./chat-fixture.ts";

await checkChat(
  "first-bot",
  async ({ chitti, page, base, touch, shot }) => {
    const { log } = chitti;
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const form = page.locator("form.new-bot");
    const open = async () => {
      await page.goto(`${base}/`);
      if (touch) await button("Bots").click();
      await page.locator(".fab[aria-label=\"New bot\"]").click();
      await form.waitFor();
    };
    await open();
    const name = form.getByPlaceholder("money");
    await name.fill("Trip Planner");
    await form.getByRole("radio", { name: "teal", exact: true }).click();
    await form.getByRole("radio", { name: "Pebble", exact: true }).click();
    assert(await form.getByRole("checkbox", { name: /primary bot/ }).isChecked());
    assert.equal(await form.getByLabel(/First request/).isVisible(), false);
    await shot("create");
    await form.getByRole("button", { name: "Create Trip Planner", exact: true }).click();
    await page.waitForURL(`${base}/b/trip-planner`);
    await button("Work together").waitFor();
    const trip = () => log.state().bots["trip-planner"]!;
    assert.equal(trip().bot.name, "Trip Planner");
    assert.equal(trip().bot.primary, true);
    assert.equal(trip().bot.color, "teal");
    assert.equal(trip().bot.blob, 2);
    assert.deepEqual(trip().bot.apps, []);
    assert.deepEqual(trip().bot.memoryFrom ?? [], []);
    assert.equal(trip().bot.template, undefined);
    assert.deepEqual(trip().bot.screenAccess, { browser: true, mac: true, downloads: "ask" });
    await shot("hello");
    await button("Work together").click();
    const compose = page.getByLabel("Message Trip Planner", { exact: true });
    assert.match(await compose.inputValue(), /split this job/);
    assert(await compose.evaluate((el) => document.activeElement === el));
    assert.equal(trip().items.length, 0);
    assert(
      await compose.evaluate(
        (el: HTMLTextAreaElement) => el.selectionStart === el.value.length && el.selectionEnd === el.value.length,
      ),
    );
    await compose.fill("");
    await button("Set a rule").click();
    assert.match(await compose.inputValue(), /Ask me before/);
    await compose.fill("");
    await page.goto(`${base}/`);
    await page.locator('.bot:has([aria-label="Primary bot"])').click();
    await page.waitForURL(`${base}/b/trip-planner`);
    await open();
    await name.fill("Trip Planner");
    await form.getByText(/taken/).waitFor();
    await name.fill("Rail");
    assert.equal(await form.getByRole("checkbox", { name: /primary bot/ }).count(), 0);
    assert.equal(await form.getByRole("combobox", { name: "Template" }).count(), 0);
    await button("Add a first request").click();
    const request = "Compare trains and report prices. Skip booking.";
    const requestField = form.getByPlaceholder("What should I do now?");
    assert(await requestField.evaluate((el) => document.activeElement === el));
    await requestField.fill(request);
    await form.getByRole("button", { name: /^Memory/ }).click();
    await form.getByRole("button", { name: "trip-planner", exact: true }).click();
    await form.getByRole("radiogroup", { name: "Downloads" }).getByRole("radio", { name: "Never" }).click();
    await form.locator(".np-access").scrollIntoViewIfNeeded();
    await shot("review");
    await form.getByRole("button", { name: "Create and send", exact: true }).click();
    await page.waitForURL(`${base}/b/rail`);
    await page.getByText(request, { exact: true }).first().waitFor();
    const rail = () => log.state().bots.rail!;
    assert.equal(rail().items.filter((i) => i.kind === "user").length, 1);
    assert.deepEqual(rail().bot.memoryFrom, ["trip-planner"]);
    assert.equal(rail().bot.template, undefined);
    assert.deepEqual(rail().bot.screenAccess, { browser: true, mac: true, downloads: "deny" });
    assert(!rail().bot.primary);
    assert.deepEqual(rail().bot.apps, []);
    await button("Rail: details").click();
    await button("Make primary").click();
    await button("Replace").waitFor();
    assert.equal(trip().bot.primary, true);
    await shot("replace");
    await button("Replace").click();
    await page.locator(".bot-profile .value").filter({ hasText: "Primary" }).waitFor();
    assert.equal(trip().bot.primary, false);
    assert.equal(rail().bot.primary, true);
    assert.equal(rail().items.filter((i) => i.kind === "user").length, 1);
    assert.equal(trip().items.length, 0);
    await page.goto(`${base}/`);
    await page.locator('.bot:has([aria-label="Primary bot"])').filter({ hasText: "Rail" }).waitFor();
    await shot("home");
    await open();
    const focusedIn = () =>
      page.evaluate(() => {
        const el = document.activeElement;
        return el?.closest("fieldset")?.getAttribute("aria-label") ?? el?.tagName ?? null;
      });
    assert(await name.evaluate((el) => document.activeElement === el));
    await page.keyboard.press("Tab");
    assert.equal(await focusedIn(), "Bot color");
    const before = await page.evaluate(() => (document.activeElement as HTMLInputElement).getAttribute("aria-label"));
    await page.keyboard.press("ArrowRight");
    const after = await page.evaluate(() => (document.activeElement as HTMLInputElement).getAttribute("aria-label"));
    assert.notEqual(after, before);
    await page.keyboard.press("Tab");
    assert.equal(await focusedIn(), "Bot shape");
    await page.keyboard.press("Tab");
    assert.equal(await focusedIn(), "TEXTAREA");
    await page.keyboard.type("Groceries every week, and plan meals around them.");
    assert.equal(await name.inputValue(), "groceries");
    await page.keyboard.press("Control+Enter");
    await page.waitForURL(`${base}/b/groceries`);
    const groceries = log.state().bots.groceries!.bot;
    assert.equal(groceries.color, after);
    assert.equal(groceries.about, "Groceries every week, and plan meals around them.");
    assert.deepEqual(groceries.apps, []);
    assert.deepEqual(groceries.memoryFrom ?? [], []);
    assert.deepEqual(groceries.screenAccess, { browser: true, mac: true, downloads: "ask" });
    assert.equal(groceries.template, undefined);
  },
  { empty: true },
);
