import assert from "node:assert/strict";
import { checkChat } from "./chat-fixture.ts";

await checkChat("exchange", async ({ page, chitti, base, shot }) => {
  const { log } = chitti;
  log.append({ type: "plugin.set", plugin: "handoff", on: true });
  for (const id of ["travel", "budget", "calendar"])
    assert(chitti.dispatch(id, { type: "bot.create", id, job: "Plan travel", apps: ["plugin.handoff"] }).ok);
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
    .locator(".chat .ev")
    .filter({ hasText: /budget/i })
    .last();
  await row.click();
  const said = page.locator(".evbody");
  await said.getByText("Can we include the shuttle?").waitFor();
  await said.getByText("Yes. The shuttle adds $9.").waitFor();
  await said.getByRole("button", { name: "Open budget" }).waitFor();
  await shot("said");
  await row.click();
  await said.waitFor({ state: "detached" });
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
