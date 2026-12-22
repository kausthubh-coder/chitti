import assert from "node:assert/strict";
import { checkChat } from "./chat-fixture.ts";

declare global {
  interface Window {
    deliveryTest: {
      mode: "accept" | "drop" | "hold";
      ids: string[];
      stored: boolean[];
      lost: boolean;
      denied: boolean;
      removeDevice?: () => void;
    };
  }
}

await checkChat("reload-delivery", async ({ page, base, chitti, shot, touch }) => {
  const botId = "travel";
  assert(chitti.dispatch("travel", { type: "bot.create", id: botId, about: "Plan a trip", apps: [] }).ok);
  chitti.log.append({
    type: "item.added",
    item: { kind: "bot", id: "trains", botId, at: Date.now(), harness: null, text: "Take the coastal train." },
  });
  const key = "chitti.pending-chat.v1";
  await page.context().addInitScript((key) => {
    window.deliveryTest = { mode: "accept", ids: [], stored: [], lost: false, denied: false };
    const test = window.deliveryTest;
    const put = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
      if (test.denied && name === key) throw new DOMException("No space", "QuotaExceededError");
      put.call(this, name, value);
    };
    class FixtureSocket extends window.WebSocket {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        test.removeDevice = () => this.close(4403, "Removed by test");
        this.addEventListener("message", (event) => {
          const frame = JSON.parse(event.data);
          if (test.mode === "hold" && frame.type === "receipt" && test.ids.includes(frame.receipt.commandId)) {
            event.stopImmediatePropagation();
            test.lost = true;
          }
        });
      }
      override send(data: Parameters<WebSocket["send"]>[0]) {
        if (typeof data === "string") {
          const frame = JSON.parse(data);
          if (frame.type === "command" && frame.command.type === "chat.send") {
            test.ids.push(frame.commandId);
            test.stored.push(Boolean(sessionStorage.getItem(key)?.includes(frame.commandId)));
            if (test.mode === "drop") return;
          }
        }
        return super.send(data);
      }
    }
    window.WebSocket = FixtureSocket;
  }, key);
  const entry = page.getByLabel("Message travel", { exact: true });
  const send = page.getByRole("button", { name: "Send", exact: true });
  const recovery = page.locator(".chat .unsent");
  const ids = () => page.evaluate(() => window.deliveryTest.ids);
  const saved = () => page.evaluate((key) => sessionStorage.getItem(key), key);
  const mode = (mode: Window["deliveryTest"]["mode"]) =>
    page.evaluate((mode) => {
      window.deliveryTest.mode = mode;
    }, mode);
  const messages = (text: string) =>
    chitti.log.state().bots[botId]!.items.filter((i) => i.kind === "user" && i.text === text);
  const reload = async () => {
    const ready = page.waitForResponse((r) => r.url().endsWith("/api/me?recovery=1"));
    await page.reload();
    await ready;
    await entry.waitFor();
  };
  await page.goto(`${base}/b/travel`);
  await entry.waitFor();
  await mode("hold");
  await entry.fill("Compare fares");
  await send.click();
  await page.waitForFunction(() => window.deliveryTest.lost);
  assert.deepEqual(await page.evaluate(() => window.deliveryTest.stored), [true]);
  const accepted = (await ids())[0]!;
  assert.equal(chitti.log.receipt(accepted)?.ok, true);
  await page.locator(`#m-${accepted}`).waitFor();
  assert.equal(await recovery.count(), 0);
  const confirmed = page.waitForResponse((r) => r.url().endsWith(`/${accepted}/receipt`));
  await reload();
  assert.equal((await confirmed).status(), 200);
  await page.waitForFunction((key) => !sessionStorage.getItem(key), key);
  assert.deepEqual(await ids(), []);
  assert.equal(messages("Compare fares").length, 1);

  await mode("drop");
  await entry.fill("  Reserve my seat  ");
  const quoteText = touch ? "Take the coastal train." : "coastal train";
  if (touch) {
    await page.locator("#m-trains article").click({ button: "right" });
    await page.locator(".tbmenu").getByRole("button", { name: "Reply" }).click();
  } else {
    await page.locator("#m-trains article").evaluate((article) => {
      const walk = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) {
        const start = walk.currentNode.textContent!.indexOf("coastal train");
        if (start < 0) continue;
        const range = document.createRange();
        range.setStart(walk.currentNode, start);
        range.setEnd(walk.currentNode, start + "coastal train".length);
        getSelection()!.removeAllRanges();
        getSelection()!.addRange(range);
        return;
      }
      throw Error("Missing reply target");
    });
    await page.getByRole("button", { name: "Add to chat" }).click();
  }
  await page
    .locator('.comp input[type="file"]')
    .setInputFiles({ name: "seats.txt", mimeType: "text/plain", buffer: Buffer.from("Window seat") });
  await page.locator(".tray li").waitFor();
  await send.click();
  const missing = (await ids())[0]!;
  assert(missing);
  const stored = JSON.parse((await saved())!).messages[0];
  assert.equal(stored.id, missing);
  assert.equal(stored.draft.text, "  Reserve my seat  ");
  assert.equal(stored.draft.reply.quote.id, "trains");
  assert.equal(stored.draft.reply.quote.text, quoteText);
  assert.equal(stored.draft.files[0].path, "files/seats.txt");
  assert.equal(stored.draft.files[0].preview, null);
  const other = await page.context().newPage();
  await other.goto(`${base}/b/travel`);
  await other.getByLabel("Message travel", { exact: true }).waitFor();
  assert.equal(await other.evaluate((key) => sessionStorage.getItem(key), key), null);
  await other.close();
  const opened = page.waitForEvent("popup");
  await page.evaluate(() => {
    window.open(location.href, "_blank");
  });
  const copied = await opened;
  await copied.locator(".unsent").getByRole("button", { name: "Resend" }).waitFor({ timeout: 8500 });
  assert.deepEqual(await copied.evaluate(() => window.deliveryTest.ids), []);
  assert.equal(messages("Reserve my seat").length, 0);
  await copied.close();
  const receiptPath = `**/api/commands/${missing}/receipt`;
  await page.route(receiptPath, (route) => route.fulfill({ status: 503 }));
  await reload();
  await recovery.getByRole("button", { name: "Check" }).waitFor();
  await entry.fill("New thought");
  await recovery.getByRole("button", { name: "Check" }).click();
  await recovery.filter({ hasText: "Not sure this was delivered" }).waitFor();
  assert.deepEqual(await ids(), []);
  assert.equal(messages("Reserve my seat").length, 0);
  await shot("unknown");
  await page.unroute(receiptPath);
  await recovery.getByRole("button", { name: "Check" }).click();
  const retry = recovery.getByRole("button", { name: "Resend" });
  await retry.waitFor();
  assert.deepEqual(await ids(), []);
  await shot("retry");
  await retry.click();
  await page.waitForFunction((key) => !sessionStorage.getItem(key), key);
  assert.deepEqual(await ids(), [missing]);
  assert.equal(await entry.inputValue(), "New thought");
  const delivered = messages("Reserve my seat");
  assert.equal(delivered.length, 1);
  const item = delivered[0]!;
  assert(item.kind === "user");
  assert.equal(item.replyTo?.id, "trains");
  assert.equal(item.replyTo.text, quoteText);
  assert.deepEqual(item.attachments, [{ path: "files/seats.txt" }]);
  await shot("sent");

  await mode("drop");
  await entry.fill("Arrives late");
  await send.click();
  const late = (await ids()).at(-1)!;
  await reload();
  await retry.waitFor();
  assert(chitti.dispatch(late, { type: "chat.send", botId, text: "Arrives late" }).ok);
  await page.waitForFunction((key) => !sessionStorage.getItem(key), key);
  assert.equal(await recovery.count(), 0);
  assert.equal(messages("Arrives late").length, 1);
  assert.deepEqual(await ids(), []);

  await mode("drop");
  await entry.fill("Keep this rejected message");
  await send.click();
  const failed = (await ids())[0]!;
  chitti.log.commit(failed, () => {
    throw Error("That message is gone.");
  });
  await reload();
  const review = recovery.getByRole("button", { name: "Edit" });
  await review.waitFor();
  await entry.fill("A different message");
  await shot("rejected");
  await review.click();
  assert.equal(await entry.inputValue(), "Keep this rejected message");
  await page.locator(".saved-draft").getByRole("button", { name: "Review" }).click();
  assert.equal(await entry.inputValue(), "A different message");
  assert.equal(await saved(), null);
  await page.evaluate(() => {
    window.deliveryTest.denied = true;
  });
  await send.click();
  await page.getByText("Nothing was sent.", { exact: false }).waitFor();
  assert.equal(await entry.inputValue(), "A different message");
  assert.deepEqual(await ids(), []);
  await shot("denied");

  await page.evaluate(() => {
    window.deliveryTest.denied = false;
  });
  await mode("drop");
  await entry.fill("Use the password form");
  await send.click();
  assert.equal(await saved(), null);
  assert.deepEqual(await page.evaluate(() => window.deliveryTest.stored), [false]);
  await reload();

  const staged = async (text: string) => {
    await mode("drop");
    await entry.fill(text);
    await send.click();
    assert((await saved())?.includes(text));
  };
  const stale = async () => {
    await reload();
    await page.waitForFunction((key) => !sessionStorage.getItem(key), key);
    assert.deepEqual(await ids(), []);
    assert.equal(await recovery.count(), 0);
    assert.equal(await entry.inputValue(), "");
  };
  const identity = "**/api/me?recovery=1";
  await staged("Older instance of this bot");
  await page.evaluate((key) => {
    const data = JSON.parse(sessionStorage.getItem(key)!);
    data.messages[0].createdSeq = -1;
    sessionStorage.setItem(key, JSON.stringify(data));
  }, key);
  await stale();
  for (const override of [
    { deviceId: "different-device" },
    { ledgerId: "different-database" },
    { user: "different-viewer" },
  ]) {
    await staged("Not for another session");
    await page.route(identity, async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...(await response.json()), ...override } });
    });
    await stale();
    await page.unroute(identity);
    await reload();
  }
  await staged("Clear this when the device is removed");
  await page.route("**/device-sign-in?*", (route) =>
    route.fulfill({ contentType: "text/html", body: "<p>Sign in</p>" }),
  );
  await page.evaluate(() => window.deliveryTest.removeDevice?.());
  await page.waitForURL("**/device-sign-in?*");
  assert.equal(await saved(), null);
});
