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
  const senders = async () => {
    await page.getByRole("button", { name: /: details$/ }).click();
    const pane = page.getByRole("complementary", { name: /details$/ });
    await pane.getByRole("button", { name: /^Can use/ }).click();
    await pane.getByRole("button", { name: /^Who may message it/ }).click();
    return pane;
  };
  const allowed = () => log.state().bots.travel?.bot.handoffFrom;
  const settled = (on: string) => page.locator(`[role=switch][aria-checked="${on}"]`);
  const pane = await senders();
  const anyone = pane.getByRole("switch", { name: /^Any bot/ });
  if ((await anyone.getAttribute("aria-checked")) === "true") await anyone.click();
  await settled("true")
    .filter({ hasText: /budget/i })
    .click();
  await settled("false")
    .filter({ hasText: /budget/i })
    .waitFor();
  assert(!allowed()?.includes("budget"));
  assert(allowed()?.includes("calendar"));
  await shot("inbox");
  await page.reload();
  await senders();
  await settled("false")
    .filter({ hasText: /budget/i })
    .waitFor();
  await anyone.click();
  await settled("true")
    .filter({ hasText: /^Any bot/ })
    .waitFor();
  assert.equal(allowed(), null);
});
