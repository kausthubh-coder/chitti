import assert from "node:assert/strict";
import { postQuestion } from "../../apps/server/src/cards/ledger.ts";
import { checkChat } from "./chat-fixture.ts";

await checkChat("stray-keys", async ({ page, chitti, base, shot }) => {
  const { log } = chitti;
  const ask = (botId: string, id: string, prompt: string, labels: string[]) =>
    postQuestion(
      log,
      botId,
      id,
      { type: "question", prompt, options: labels.map((label, i) => ({ key: "ABCDE"[i]!, label })) },
      { kind: "message" },
    );
  const answer = (id: string) => log.state().cards[id]?.close?.answer;
  const open = () => ["flight", "plan", "cleaner", "seat", "ship"].filter((id) => log.state().cards[id] && !answer(id));
  const card = (prompt: string) => page.getByRole("region", { name: prompt, exact: true });
  const focused = () =>
    page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent);
  const dialog = page.locator("dialog[open]");

  for (const id of ["travel", "money", "home"])
    assert(chitti.dispatch(`make-${id}`, { type: "bot.create", id, job: "Help", apps: [] }).ok);
  ask("travel", "flight", "Which flight?", ["United", "Delta"]);
  ask("travel", "seat", "Aisle or window?", ["Aisle", "Window"]);
  ask("money", "plan", "Cancel which plan?", ["Netflix", "Spotify"]);
  ask("home", "cleaner", "Which day for the cleaner?", ["Monday", "Tuesday"]);

  await page.goto(`${base}/needs`);
  await card("Cancel which plan?").waitFor();
  await page.keyboard.type("bca");
  await page.waitForTimeout(400);
  assert.deepEqual(open(), ["flight", "plan", "cleaner", "seat"], "Letters on Needs you answer nobody");
  await card("Which flight?").getByText("Which flight?").click();
  await page.keyboard.press("b");
  await card("Aisle or window?").waitFor();
  await shot("next-question");
  assert.deepEqual(answer("flight"), { type: "option", key: "B" });
  assert.deepEqual(open(), ["plan", "cleaner", "seat"], "A letter answers only the question he is on");
  await page.keyboard.press("a");
  await card("Aisle or window?").waitFor({ state: "detached" });
  assert.deepEqual(answer("seat"), { type: "option", key: "A" }, "The keyboard goes on with the card's next question");

  await page.goto(`${base}/b/money`);
  await card("Cancel which plan?").waitFor();
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await page.keyboard.type("because of my card, both");
  await page.waitForTimeout(400);
  assert.deepEqual(open(), ["plan", "cleaner"], "A sentence typed on the page answers nothing");

  await page.goto(`${base}/b/cto/thread/${encodeURIComponent(Object.keys(log.state().t3Threads)[0]!)}`);
  await page.locator(".threadview").waitFor();
  ask("cto", "ship", "Ship it?", ["Yes", "No"]);
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await page.waitForTimeout(400);
  await page.keyboard.press("b");
  await page.waitForTimeout(400);
  assert.deepEqual(
    open(),
    ["plan", "cleaner", "ship"],
    "A letter over a coding thread leaves the chat behind it alone",
  );

  await page.goto(`${base}/b/travel`);
  const box = page.getByLabel("Message travel", { exact: true });
  const profile = page.getByRole("complementary", { name: "travel details" });
  const details = page.getByRole("button", { name: "travel: details", exact: true });
  await details.click();
  for (const name of ["Edit", "Start over", "Delete travel"]) {
    await profile.getByRole("button", { name, exact: true }).focus();
    await page.keyboard.press("Enter");
    await dialog.waitFor();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    assert.equal(await focused(), name, `Closing ${name} gives the keyboard back to its button`);
  }
  await page.keyboard.press("Escape");
  await profile.waitFor({ state: "detached" });

  await page.goto(`${base}/rules`);
  const add = page.getByRole("button", { name: "Add a rule", exact: true });
  await add.click();
  const rule = dialog.getByRole("textbox");
  await rule.fill("You can post on X without asking");
  const field = (await rule.boundingBox())!;
  const sheet = (await dialog.boundingBox())!;
  const outside = [sheet.x + sheet.width / 2, sheet.y / 2] as const;
  await page.mouse.move(field.x + 60, field.y + 12);
  await page.mouse.down();
  await page.mouse.move(...outside, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  assert.equal(await dialog.count(), 1, "Selecting past the edge keeps the sheet open");
  assert.equal(await rule.inputValue(), "You can post on X without asking");
  await shot("selected-past-the-edge");
  await page.mouse.click(...outside);
  await dialog.waitFor({ state: "detached" });
  assert.equal(await focused(), "Add a rule");

  const addRoutine = async () => {
    await details.click();
    await profile.getByRole("button", { name: "Add a routine", exact: true }).click();
    await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Message travel");
  };
  await page.goto(`${base}/b/travel`);
  await box.fill("Compare the three hotels");
  await addRoutine();
  assert.equal(await box.inputValue(), "Compare the three hotels", "Add a routine keeps his draft");
  await shot("draft-kept");
  await page.goto(`${base}/b/travel`);
  await addRoutine();
  await page.keyboard.type("check prices");
  assert.equal(await box.inputValue(), "Set up a routine to check prices");
});
