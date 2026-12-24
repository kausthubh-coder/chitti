import assert from "node:assert/strict";
import { checkChat } from "./chat-fixture.ts";

declare global {
  interface Window {
    answer: () => void;
  }
}

await checkChat("open-again", async ({ page, base, chitti, shot, touch }) => {
  await page.context().addInitScript(() => {
    if (localStorage.getItem("slow") === null) return;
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
  said("stand", "The oak stand is the best one.");

  await page.goto(`${base}/device-assets/none`).catch(() => {});
  await page.evaluate(() => localStorage.setItem("slow", "1"));
  for (const path of ["/", "/b/research", "/needs"]) {
    await page.goto(base + path);
    await page.waitForTimeout(300);
    const text = await page.locator("body").innerText();
    for (const wrong of ["No bots yet", "No bot named", "Nothing needs you"])
      assert(!text.includes(wrong), `${path} says "${wrong}" before Chitti answered`);
    if (path === "/b/research") await shot("first-visit-waiting");
    await answer();
    await page.locator('[data-chat="research"]').waitFor({ state: "attached" });
  }

  await page.goto(`${base}/b/research`);
  await answer();
  await page.locator("#m-stand").waitFor();
  await page.goto("about:blank");
  said("lamp", "A lamp goes with it.");
  await page.goto(`${base}/b/research`);
  await page.locator("#m-stand").waitFor();
  await page.locator('[data-chat="school"]').waitFor({ state: touch ? "attached" : "visible" });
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
});
