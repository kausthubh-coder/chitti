import assert from "node:assert/strict";
import type { Card } from "@chitti/core/protocol";
import { postCard, postQuestion } from "../../apps/server/src/cards/ledger.ts";
import { checkChat } from "./chat-fixture.ts";

await checkChat("shortcuts", async ({ page, chitti, base, shot }) => {
  const { log } = chitti;
  const ask = (id: string, prompt: string, labels: string[]) =>
    postQuestion(
      log,
      "travel",
      id,
      { type: "question", prompt, options: labels.map((label, i) => ({ key: "ABCDE"[i]!, label })) },
      { kind: "message" },
    );
  const answer = (id: string) => log.state().cards[id]?.close?.answer;
  const said = () => log.state().bots.travel!.items.flatMap((item) => (item.kind === "user" ? [item.text] : []));
  const card = (prompt: string) => page.getByRole("region", { name: prompt, exact: true });
  const box = page.getByLabel("Message travel", { exact: true });
  const hint = page.locator(".letterhint");
  const on = page.locator(".cop.on");
  const sheet = page.getByRole("dialog", { name: "Keyboard shortcuts" });

  for (const id of ["travel", "money"])
    assert(chitti.dispatch(`make-${id}`, { type: "bot.create", id, job: "Help", apps: [] }).ok);
  ask("flight", "Which flight?", ["United at 9:05", "Delta at 11:40"]);
  await page.goto(`${base}/b/travel`);
  await card("Which flight?").waitFor();
  await box.click();

  if (await page.evaluate(() => matchMedia("(pointer: coarse) and (hover: none)").matches)) {
    await page.keyboard.press("b");
    await page.waitForTimeout(200);
    assert.equal(await on.count(), 0, "On a touch screen Enter is a new line, so a letter stays a letter");
    await page.goto(`${base}/settings`);
    await page.getByText("Notifications", { exact: true }).waitFor();
    assert.equal(await page.getByText("Keyboard shortcuts").count(), 0);
    return;
  }

  await page.keyboard.press("b");
  await hint.getByText("Answer B: Delta at 11:40").waitFor();
  assert.equal(await on.textContent(), "BDelta at 11:40");
  await shot("letter");
  await page.keyboard.type("ecause of my knee, aisle");
  assert.equal(await box.inputValue(), "because of my knee, aisle", "A message can start with a letter");
  assert.equal(await on.count(), 0);
  assert.equal(await hint.textContent(), "");
  await box.fill("");
  await page.keyboard.press("b");
  await on.waitFor();
  await page.keyboard.press("Backspace");
  assert.equal(await on.count(), 0);
  for (const keys of ["Control+b", "Meta+b", "Alt+b"]) {
    await page.keyboard.press(keys);
    assert.equal(await on.count(), 0, `${keys} is not a letter`);
    await box.fill("");
  }
  await page.keyboard.down("b");
  await page.keyboard.down("b");
  await page.keyboard.up("b");
  assert.equal(await on.count(), 0, "A held key picks nothing");
  await box.fill("b");
  assert.equal(await on.count(), 0, "Only a pressed key picks an answer");
  await box.fill("");
  assert.equal(answer("flight"), undefined);

  await page.keyboard.press("b");
  await on.waitFor();
  await page.keyboard.press("Enter");
  await card("Which flight?").waitFor({ state: "detached" });
  assert.deepEqual(answer("flight"), { type: "option", key: "B" });
  assert.equal(await box.inputValue(), "");
  assert.deepEqual(said(), ["B. Delta at 11:40"], "Only the answer is said, not the letter");

  ask("hotel", "Which hotel?", ["Near the airport", "In the city"]);
  await card("Which hotel?").waitFor();
  await page.keyboard.press("b");
  await on.waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await on.count(), 0);
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>(".fld textarea")?.value === "");
  await page.waitForTimeout(300);
  assert.equal(said().at(-1), "b", "After Escape the letter is a message");
  assert.notEqual(answer("hotel")?.type, "option");

  ask("seat", "Aisle or window?", ["Aisle", "Window"]);
  await card("Aisle or window?").waitFor();
  await box.click();
  await page.keyboard.press("a");
  await on.waitFor();
  assert(
    chitti.dispatch("elsewhere", {
      type: "card.answer",
      botId: "travel",
      itemId: "seat",
      answer: { type: "dismissed" },
    }).ok,
  );
  ask("meal", "Which meal?", ["Pasta", "Curry"]);
  await card("Which meal?").waitFor();
  assert.equal(await on.count(), 0, "A letter never moves to another question");
  await box.fill("");
  await page.keyboard.press("c");
  await hint.getByText("Write your own answer").waitFor();
  await page.keyboard.press("Enter");
  const own = card("Which meal?").getByRole("textbox", { name: "Which meal?" });
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Which meal?");
  await own.fill("Just fruit");
  await own.press("Enter");
  await card("Which meal?").waitFor({ state: "detached" });
  assert.deepEqual(answer("meal"), { type: "values", values: { answer: "Just fruit" } });

  ask("bag", "Checked bag?", ["Yes", "No"]);
  const payment: Card = {
    type: "approval",
    action: "pay",
    title: "Pay for the flight?",
    rows: [["Total", "$212.40"]],
    confirm: "Pay $212.40",
    decline: "Not now",
  };
  postCard(log, "travel", "pay", payment, { kind: "message" });
  await page.getByText("Pay for the flight?").first().waitFor();
  await box.click();
  for (const letter of ["a", "b", "y"]) {
    await box.fill("");
    await page.keyboard.press(letter);
    assert.equal(await on.count(), 0, "Nothing is picked while an approval is the newest card");
    assert.equal(await hint.textContent(), "");
  }
  assert.equal(log.state().cards.pay!.status, "open");
  assert.equal(log.state().cards.bag!.status, "open");
  await box.fill("");

  await page.keyboard.press("?");
  assert.equal(await box.inputValue(), "?", "A question mark can be typed");
  assert.equal(await sheet.count(), 0);
  await box.fill("");
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await page.keyboard.press("?");
  await sheet.waitFor();
  await shot("sheet");
  await page.keyboard.press("Alt+PageDown");
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "detached" });
  assert.equal(new URL(page.url()).pathname, "/b/travel", "Keys under an open sheet do nothing");

  await box.fill("A draft");
  await page.keyboard.press("Alt+PageDown");
  await page.waitForTimeout(200);
  assert.equal(new URL(page.url()).pathname, "/b/travel", "With text in the box the page keys stay with the text");
  await box.fill("");

  const seen = new Set<string>();
  const bots = Object.keys(log.state().bots).length;
  for (let i = 0; i < bots; i++) {
    const from = page.url();
    await page.keyboard.press("Alt+PageDown");
    await page.waitForFunction((url) => location.href !== url, from);
    seen.add(new URL(page.url()).pathname);
  }
  assert.equal(seen.size, bots, "Next chat reaches every chat");
  assert.equal(new URL(page.url()).pathname, "/b/travel");
  await page.keyboard.press("Alt+PageUp");
  await page.waitForFunction(() => location.pathname !== "/b/travel");
  await page.keyboard.press("Alt+PageDown");
  await page.waitForFunction(() => location.pathname === "/b/travel");

  await page.goto(`${base}/settings`);
  await page.getByRole("button", { name: /Keyboard shortcuts/ }).click();
  await sheet.waitFor();
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "detached" });
});
