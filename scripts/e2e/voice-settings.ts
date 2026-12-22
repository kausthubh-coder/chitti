import assert from "node:assert/strict";
import { checkChat } from "./chat-fixture.ts";

await checkChat("voice-settings", async ({ chitti, page, base, shot }) => {
  const botId = "school";
  const { log } = chitti;
  for (let index = 0; index < 22; index++) {
    const callId = `voice-${index}`;
    log.append(
      {
        type: "call.started",
        botId,
        callId,
        from: "you",
        reason: null,
        ...(index % 2 ? {} : { assistant: true as const }),
      },
      { type: "call.answered", botId, callId },
      { type: "call.said", botId, callId, role: "you", text: `Check the reading for week ${index + 1}.` },
      { type: "call.said", botId, callId, role: "bot", text: `The next chapter is ${index + 1}.` },
      { type: "call.did", botId, callId, text: `Checked week ${index + 1}.` },
      { type: "call.ended", botId, callId, status: "ended" },
    );
  }
  for (let i = 0; i < 310; i++)
    log.append({
      type: "item.added",
      item: { kind: "note", botId, id: `note-${i}`, text: "Newer message", at: Date.now() },
    });
  assert(!log.state().bots[botId]?.items.some((i) => i.id === "voice-0"));
  const details = async () => {
    await page.goto(`${base}/b/school`);
    await page.getByRole("button", { name: "school: details", exact: true }).click();
    await page.getByRole("button", { name: "Voice and calls", exact: true }).click();
    await page.getByLabel("Persona", { exact: true }).waitFor();
  };
  await details();
  const voice = page.getByRole("region", { name: "Voice", exact: true });
  const persona = voice.getByLabel("Persona", { exact: true });
  const name = "Vale";
  const choice = voice.getByRole("radio", { name, exact: true });
  await choice.check();
  const preference = "Keep it brief. Say the deadline first, then pause.";
  await persona.fill(preference);
  await voice.getByRole("button", { name: "Save voice", exact: true }).click();
  await voice.getByRole("status").filter({ hasText: "Saved" }).waitFor();
  assert.deepEqual(log.state().bots[botId]!.bot.voiceSettings, {
    voice: "vale",
    persona: preference,
    speed: "normal",
    language: "auto",
  });
  assert.equal(log.state().bots.inbox?.bot.voiceSettings, undefined);
  await details();
  assert(await choice.isChecked());
  assert.equal(await persona.inputValue(), preference);
  await persona.fill("Unsaved draft");
  await voice.getByRole("button", { name: "Cancel", exact: true }).click();
  assert.equal(await persona.inputValue(), preference);
  await voice.evaluate((node) => node.scrollIntoView({ block: "start" }));
  await shot("saved");
  const history = page.getByRole("region", { name: "Calls and assistant" });
  await history.getByRole("button", { name: "Show more", exact: true }).click();
  await history.getByRole("button", { name: "Older calls", exact: true }).click();
  const first = history.locator(".vh-row").filter({ hasText: "Check the reading for week 1." });
  await first.getByRole("button").first().click();
  await first.getByText("The next chapter is 1.", { exact: false }).waitFor();
  assert.equal(await history.locator(".vh-row").count(), 22);
  assert.equal(await first.getByRole("button", { name: "Call back" }).count(), 0);
  await first.getByText("Checked week 1.", { exact: true }).waitFor();
  await first.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await shot("archive");
});
