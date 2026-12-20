import assert from "node:assert/strict";
import { checkChat } from "./chat-fixture.ts";

await checkChat(
  "first-bot",
  async ({ chitti, page, base, touch, shot }) => {
    const { log } = chitti;
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const form = page.locator("form.new-bot");
    const open = async () => {
      await page.goto(`${base}/today`);
      if (touch) await button("Bots").click();
      await button("New bot").click();
      await form.waitFor();
    };
    await open();
    const name = form.getByPlaceholder("money");
    await name.fill("Trip Planner");
    await form.getByRole("button", { name: "teal", exact: true }).click();
    await form.getByRole("button", { name: "Pebble", exact: true }).click();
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
    await page.goto(`${base}/today`);
    await page.locator(".primary-link").click();
    await page.waitForURL(`${base}/b/trip-planner`);
    await open();
    await name.fill("Trip Planner");
    await form.getByText(/taken/).waitFor();
    await name.fill("Rail");
    assert.equal(await form.getByRole("checkbox", { name: /primary bot/ }).count(), 0);
    await form.locator(".setup-more > summary").click();
    const request = "Compare trains and report prices. Skip booking.";
    await form.getByPlaceholder("What should I do now?").fill(request);
    await form.getByRole("combobox", { name: "Template" }).selectOption("research");
    await form.locator("summary").filter({ hasText: "Read another bot's memory" }).click();
    await form.getByRole("button", { name: "trip-planner", exact: true }).click();
    await form.locator(".setup-summary").scrollIntoViewIfNeeded();
    await shot("review");
    await form.getByRole("button", { name: "Create and send", exact: true }).click();
    await page.waitForURL(`${base}/b/rail`);
    await page.getByText(request, { exact: true }).first().waitFor();
    const rail = () => log.state().bots.rail!;
    assert.equal(rail().items.filter((i) => i.kind === "user").length, 1);
    assert.deepEqual(rail().bot.memoryFrom, ["trip-planner"]);
    assert.equal(rail().bot.template, "research");
    assert(!rail().bot.primary);
    assert.deepEqual(rail().bot.apps, []);
    await button("Rail: details").click();
    await button("Make primary").click();
    await button("Replace primary bot").waitFor();
    assert.equal(trip().bot.primary, true);
    await shot("replace");
    await button("Replace primary bot").click();
    await page.locator(".primary-option b").filter({ hasText: "Primary bot" }).waitFor();
    assert.equal(trip().bot.primary, false);
    assert.equal(rail().bot.primary, true);
    assert.equal(rail().items.filter((i) => i.kind === "user").length, 1);
    assert.equal(trip().items.length, 0);
    await page.goto(`${base}/today`);
    await page.locator(".primary-link").filter({ hasText: "Rail" }).waitFor();
    await shot("today");
  },
  { empty: true },
);
