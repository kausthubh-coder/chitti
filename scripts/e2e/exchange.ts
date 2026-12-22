import assert from "node:assert/strict";
import { checkChat } from "./chat-fixture.ts";

await checkChat("exchange", async ({ page, chitti, base, shot }) => {
  const { log } = chitti;
  log.append({ type: "plugin.set", plugin: "handoff", on: true });
  for (const id of ["travel", "budget", "calendar"])
    assert(chitti.dispatch(id, { type: "bot.create", id, about: "Plan travel", apps: ["plugin.handoff"] }).ok);
  const ask = (
    id: string,
    from: string,
    to: string,
    task: string,
    extra: { messageOnly?: true; followUpTo?: string } = {},
  ) => log.append({ type: "handoff.asked", handoff: { id, from, to, task, ...extra } });
  const answer = (id: string, text: string) => log.append({ type: "handoff.answered", handoffId: id, text });
  ask("first", "travel", "budget", "How much can we spend?");
  answer("first", "The limit is **$120** per traveler.");
  ask("other", "travel", "calendar", "Private calendar reminder", { messageOnly: true });
  ask("second", "budget", "travel", "Both trains have a quiet car.", { messageOnly: true });
  ask("third", "travel", "budget", "Can we include the shuttle?", { followUpTo: "first" });
  answer("third", "Yes. The shuttle adds $9.");
  const url = `${base}/b/travel`;
  await page.goto(url);
  const row = page
    .locator(".handoff .note.hand")
    .filter({ hasText: /budget/i })
    .last();
  await row.click();
  const view = page.getByRole("button", { name: "View exchange" });
  await view.click();
  const panel = page.getByRole("dialog", { name: /Exchange between/i });
  await panel.getByText("Read only · 3 of 3 exchanges").waitFor();
  assert.equal(await panel.locator("article").count(), 3);
  assert(!((await panel.textContent()) ?? "").includes("Private calendar"));
  assert.match((await panel.textContent()) ?? "", /Follow-up to “How much can we spend/);
  await panel.getByText("Note · No answer requested").waitFor();
  await shot("both");
  const input = panel.getByRole("searchbox");
  await input.fill("Shuttle $9");
  assert.equal(await panel.locator("article").count(), 1);
  await input.fill("private");
  await panel.getByText("No messages match your search.").waitFor();
  await input.fill("");
  await panel.getByText("Read only · 3 of 3 exchanges").waitFor();
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "detached" });
  assert(await view.evaluate((node) => document.activeElement === node));
  await page.getByRole("button", { name: /: details$/ }).click();
  await page.getByRole("button", { name: "Access and plugins", exact: true }).click();
  const settings = page.locator(".inbox-settings");
  await settings.getByRole("button", { name: /Bot inbox/ }).click();
  await settings.getByRole("button", { name: "Selected bots" }).click();
  const sender = settings.getByRole("checkbox", { name: /budget/i });
  await sender.waitFor();
  assert(await sender.isChecked());
  await sender.click();
  await settings
    .locator(".inbox-sender")
    .filter({ hasText: /budget/i })
    .locator("input:not(:checked)")
    .waitFor();
  await settings.getByText("Saving…").waitFor({ state: "hidden" });
  await page.waitForFunction(
    () => document.querySelector<HTMLInputElement>(".inbox-settings fieldset")?.disabled === false,
  );
  assert(!log.state().bots.travel?.bot.handoffFrom?.includes("budget"));
  assert(log.state().bots.travel?.bot.handoffFrom?.includes("calendar"));
  await shot("inbox");
  await page.reload();
  await page.getByRole("button", { name: /: details$/ }).click();
  await page.getByRole("button", { name: "Access and plugins", exact: true }).click();
  await settings.getByRole("button", { name: /Bot inbox/ }).click();
  await sender.waitFor();
  assert(!(await sender.isChecked()));
  await settings.getByRole("button", { name: "All with Handoffs" }).click();
  await settings.getByText("Includes bots you enable later.").waitFor();
  assert.equal(log.state().bots.travel?.bot.handoffFrom, null);
});
