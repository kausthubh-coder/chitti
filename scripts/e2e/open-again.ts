import assert from "node:assert/strict";
import { checkChat } from "./chat-fixture.ts";

declare global {
  interface Window {
    answer: () => void;
  }
}

await checkChat("open-again", async ({ page, base, chitti, shot, touch }) => {
  await page.context().addInitScript(() => {
    const held: (() => void)[] = [];
    let open = false;
    window.answer = () => {
      open = true;
      for (const send of held.splice(0)) send();
    };
    window.WebSocket = class extends window.WebSocket {
      send(data: Parameters<WebSocket["send"]>[0]) {
        if (open) super.send(data);
        else held.push(() => super.send(data));
      }
    };
  });
  const said = (id: string, text: string) =>
    chitti.log.append({
      type: "item.added",
      item: { kind: "bot", id, botId: "research", at: Date.now(), harness: null, text },
    });
  const answer = () => page.evaluate(() => window.answer());
  const list = page.locator('[data-chat="school"]');
  const listShown = () => list.waitFor({ state: touch ? "attached" : "visible" });
  said("stand", "The oak stand is the best one.");

  for (const path of ["/", "/needs", "/b/research"]) {
    await page.goto(base + path);
    await page.locator(".cx").waitFor();
    await page.waitForTimeout(300);
    assert.equal(await list.count(), 0);
    for (const wrong of ["No bots yet", "No bot named", "Nothing needs you"])
      assert.equal(await page.getByText(wrong).count(), 0, `${path} says "${wrong}" before Chitti answered`);
  }
  await shot("first-visit-waiting");
  await answer();
  await listShown();
  await page.locator("#m-stand").waitFor();

  await page.goto(`${base}/favicon.svg`);
  said("lamp", "A lamp goes with it.");
  await page.goto(`${base}/b/research`);
  await page.locator("#m-stand").waitFor();
  await listShown();
  assert.equal(await page.locator("#m-lamp").count(), 0);
  await shot("return-visit-waiting");
  await answer();
  await page.locator("#m-lamp").waitFor();
  assert.equal(await page.locator("#m-stand").count(), 1);

  await page.goto(`${base}/b/gone`);
  await page.waitForTimeout(300);
  assert.equal(await page.getByText("No bot named gone").count(), 0);
  await answer();
  await page.getByText("No bot named gone").waitFor();

  await page.goto(`${base}/favicon.svg`);
  assert.ok(await page.evaluate(() => localStorage.getItem("chitti-list")));
  await page.goto(`${base}/device-sign-in.html?removed=1`);
  await page.getByRole("heading", { name: /This (phone|device) was removed/ }).waitFor();
  assert.ok(
    await page.evaluate(() => localStorage.getItem("chitti-list") === null),
    "Removed device kept its chat list",
  );
});
