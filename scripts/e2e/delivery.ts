import assert from "node:assert/strict";
import { checkChat } from "./chat-fixture.ts";

declare global {
  interface Window {
    replay: { copied: string[]; blocked: boolean; ids: string[]; dropped: boolean; reconnect?: () => void };
  }
}

await checkChat("delivery", async ({ page, base, chitti, shot, touch }) => {
  const botId = "travel";
  const body = [
    "## Train options",
    "- [x] Compare prices",
    "- [ ] Choose a seat",
    "",
    "3. Check the timetable",
    "4. Confirm the return",
    "",
    "Train | Fare",
    "--- | ---:",
    "**Coastal** | $65",
    "City express | $85",
    "",
    "```ts",
    "const fares = [65, 85];",
    "```",
    "",
    "See (https://example.com/rail_(fares)).",
  ].join("\n");
  assert(chitti.dispatch("travel", { type: "bot.create", id: botId, about: "Make travel plans", apps: [] }).ok);
  chitti.log.append({
    type: "item.added",
    item: { kind: "bot", id: "compare", botId, at: Date.now(), harness: null, text: body },
  });
  await page.addInitScript(() => {
    const replay: Window["replay"] = { copied: [], blocked: false, ids: [], dropped: false };
    window.replay = replay;
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          if (replay.blocked) throw new DOMException("Denied", "NotAllowedError");
          replay.copied.push(text);
        },
      },
    });
    const RealSocket = window.WebSocket;
    class LocalSocket extends RealSocket {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        this.addEventListener("message", (e) => {
          if (typeof e.data !== "string") return;
          const frame = JSON.parse(e.data);
          if (frame.type === "receipt" && replay.ids.includes(frame.receipt.commandId) && !replay.dropped) {
            e.stopImmediatePropagation();
            replay.dropped = true;
            replay.reconnect = () => this.close(1000, "Replay lost response");
          }
        });
      }
      override send(data: Parameters<WebSocket["send"]>[0]) {
        if (typeof data === "string") {
          const msg = JSON.parse(data);
          if (msg.type === "command" && msg.command.type === "chat.send") replay.ids.push(msg.commandId);
        }
        return super.send(data);
      }
    }
    window.WebSocket = LocalSocket;
  });
  await page.goto(`${base}/b/travel`);
  const reply = page.locator("#m-compare");
  await reply.getByRole("img", { name: "Completed" }).waitFor();
  assert.equal(await reply.getByRole("img", { name: "To do" }).count(), 1);
  assert.equal(await reply.locator("ol").getAttribute("start"), "3");
  assert.equal(await reply.locator(".md-codebar > span").textContent(), "ts");
  assert.equal(await reply.locator("a").getAttribute("href"), "https://example.com/rail_(fares)");
  await shot("format");
  await reply.getByRole("button", { name: "Copy code" }).click();
  await reply.locator(".md-codebar").getByText("Copied", { exact: true }).waitFor();
  await reply.getByRole("button", { name: "Copy table" }).click();
  assert.deepEqual(await page.evaluate(() => window.replay.copied), [
    "const fares = [65, 85];",
    "Train\tFare\nCoastal\t$65\nCity express\t$85",
  ]);
  await page.evaluate(() => {
    window.replay.blocked = true;
  });
  await reply.getByRole("button", { name: "Copy code" }).click();
  const manual = reply.getByLabel("Select code text");
  await manual.waitFor();
  assert.equal(await manual.inputValue(), "const fares = [65, 85];");
  assert(
    await manual.evaluate((e: HTMLTextAreaElement) => e.selectionEnd === e.value.length && e.selectionStart === 0),
  );
  await shot("manual");
  await reply.getByRole("heading", { name: "Train options" }).click({ button: "right" });
  await page.locator(".tbmenu").getByRole("button", { name: "Copy", exact: true }).click();
  assert.equal(await page.getByLabel("Select message text").inputValue(), body);
  await page.keyboard.press("Escape");
  const entry = page.locator(".comp textarea").first();
  await entry.fill("Compare fares");
  for (const args of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }])
    await entry.dispatchEvent("keydown", { bubbles: true, cancelable: true, key: "Enter", code: "Enter", ...args });
  assert.equal(await entry.inputValue(), "Compare fares");
  assert.deepEqual(await page.evaluate(() => window.replay.ids), []);
  await entry.press("Shift+Enter");
  assert.equal(await entry.inputValue(), "Compare fares\n");
  await entry.fill("Compare fares");
  const coarse = await page.evaluate(() => matchMedia("(pointer: coarse) and (hover: none)").matches);
  if (touch && coarse) {
    await entry.press("Enter");
    assert.equal(await entry.inputValue(), "Compare fares\n");
    await entry.press("Control+Enter");
  } else await entry.press("Enter");
  await page.waitForFunction(() => window.replay.dropped);
  await entry.fill("New unsent thought");
  const sent = page.locator(".chat article.msg.me", { hasText: "Compare fares" });
  await sent.waitFor();
  assert.equal(await page.locator(".chat .unsent").count(), 0);
  await shot("arrived");
  await page.evaluate(() => window.replay.reconnect?.());
  await page.waitForFunction(() => window.replay.ids.length === 2);
  assert.equal(await sent.count(), 1);
  const ids = await page.evaluate(() => window.replay.ids);
  assert.equal(ids[0], ids[1]);
  assert.equal(await entry.inputValue(), "New unsent thought");
  const items = chitti.log.state().bots[botId]!.items.filter((i) => i.kind === "user" && i.text === "Compare fares");
  assert.equal(items.length, 1);
});
