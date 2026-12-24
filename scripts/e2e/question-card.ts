import assert from "node:assert/strict";
import type { Card } from "@chitti/core/protocol";
import { questionOf, typedQuestion } from "@chitti/core/questions.logic";
import { postQuestion } from "../../apps/server/src/cards/ledger.ts";
import { checkChat } from "./chat-fixture.ts";

const botId = "research";

await checkChat("question-card", async ({ page, chitti, base, shot, touch }) => {
  const ask = (id: string, card: Card, waiting: string[]) =>
    postQuestion(chitti.log, botId, id, card, { kind: "message", ...(waiting.length ? { waiting } : {}) });
  const choice = (prompt: string, labels: string[], body?: string): Card => ({
    type: "question",
    prompt,
    ...(body ? { body } : {}),
    options: labels.map((label, i) => ({ key: "ABCDE"[i]!, label })),
  });
  const reference = typedQuestion("Who can be your reference?", { hint: "Name, phone, how you know them" });
  const mine = () => page.locator(".acard").filter({ has: page.locator(".cqline, .cqask") });
  const answers = () =>
    Object.values(chitti.log.state().cards).flatMap(({ botId: of, card, close }) =>
      of === botId && close?.answer && questionOf(card) ? [[questionOf(card)!.prompt, close.answer]] : [],
    );

  ask("compete", choice("Have you signed a non-compete?", ["No, never", "Yes, one is active"]), ["Halden"]);
  ask("reference", reference, ["Quill"]);
  ask("history", typedQuestion("What goes under work history?", {}), ["Larkfield"]);
  await page.goto(`${base}/b/${botId}`);
  await mine().getByText("1 of 3 · for Halden", { exact: true }).waitFor();
  ask("compete-again", choice("Have you signed a non-compete?", ["No, never", "Yes, one is active"]), ["Pinewood"]);
  await mine().getByText("1 of 3 · for Halden and Pinewood", { exact: true }).waitFor();
  assert.equal(await mine().count(), 1, "One card for all open questions");
  await mine().scrollIntoViewIfNeeded();
  await shot("three");

  ask("reference-again", reference, ["Ostra Labs", "Vell"]);
  await mine().getByRole("button", { name: "Who can be your reference? 3 waiting" }).waitFor();
  assert.equal(await mine().locator(".ct").innerText(), "Have you signed a non-compete?", "The open one stays put");
  await mine().getByRole("button", { name: "No, never" }).click();
  await page.locator("#reply-compete").getByText("No, never").waitFor();
  await mine().getByText("1 of 2 · for Quill, Ostra Labs and Vell", { exact: true }).waitFor();
  const box = mine().getByRole("textbox", { name: "Who can be your reference?" });
  await box.fill("Rowan Vale");
  await mine()
    .getByRole("button", { name: /^What goes under/ })
    .click();
  await mine()
    .getByRole("button", { name: /^Who can be/ })
    .click();
  assert.equal(await box.inputValue(), "Rowan Vale", "A half-written answer is kept");
  await shot("typed");
  await box.fill("Rowan Vale, my lab lead");
  await mine().getByRole("button", { name: "Send", exact: true }).click();
  await page.locator("#reply-reference").getByText("Rowan Vale, my lab lead").waitFor();
  await mine().getByText("for Larkfield", { exact: true }).waitFor();
  await mine().getByRole("button", { name: "Not now" }).click();
  await mine().waitFor({ state: "detached" });

  const essay = "I like small tools that do one thing well.\n\nAt the robotics lab I built one that ".repeat(6);
  ask("essay", choice("Send this answer to Halden?", ["Send it as written", "Leave it out"], essay), []);
  await mine().getByText("Send this answer to Halden?").waitFor();
  await mine().scrollIntoViewIfNeeded();
  await shot("essay");
  if (touch) await mine().getByRole("button", { name: "Something else" }).click();
  else {
    await mine().getByText("Send this answer to Halden?").click();
    await page.keyboard.press("c");
  }
  const own = mine().getByRole("textbox", { name: "Send this answer to Halden?" });
  await own.fill("Shorter, please");
  await shot("own-words");
  await own.press("Enter");
  await page.locator("#reply-essay").getByText("Shorter, please").waitFor();

  for (const n of [1, 2, 3, 4, 5]) ask(`many-${n}`, typedQuestion(`Question number ${n}?`, {}), [`Place ${n}`]);
  await mine().getByRole("button", { name: "2 more" }).click();
  await mine().getByRole("button", { name: "Question number 5? 1 waiting" }).waitFor();
  await shot("many");
  await page.goto(`${base}/`);
  await page.locator(`[data-chat="${botId}"]`).waitFor();
  await page.keyboard.press("Control+k");
  await page.getByRole("textbox", { name: "Search bots and messages" }).fill("Question number 5");
  await page.locator(".results .hit").first().click();
  await mine().locator(".ct").getByText("Question number 5?").waitFor();
  assert.deepEqual(answers(), [
    ["Have you signed a non-compete?", { type: "option", key: "A" }],
    ["Who can be your reference?", { type: "values", values: { answer: "Rowan Vale, my lab lead" } }],
    ["What goes under work history?", { type: "dismissed" }],
    ["Send this answer to Halden?", { type: "values", values: { answer: "Shorter, please" } }],
  ]);
});
