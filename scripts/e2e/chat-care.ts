import assert from "node:assert/strict";
import { checkChat, PUBLIC_ORIGIN } from "./chat-fixture.ts";

declare global {
  interface Window {
    line: { down: boolean; open: Set<WebSocket> };
  }
}

await checkChat("chat-care", async ({ page, base, chitti, shot, touch }) => {
  await page.context().addInitScript(() => {
    window.line = { down: false, open: new Set() };
    window.WebSocket = class extends window.WebSocket {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(window.line.down ? "ws://127.0.0.1:9" : url, protocols);
        window.line.open.add(this);
      }
    };
  });
  const line = (down: boolean) =>
    page.evaluate((down) => {
      window.line.down = down;
      if (down) for (const socket of window.line.open) socket.close();
    }, down);
  const said = (text: string) =>
    chitti.log.state().bots.travel!.items.filter((item) => item.kind === "user" && item.text === text).length;
  assert(chitti.dispatch("travel-made", { type: "bot.create", id: "travel", job: "Plan a trip", apps: [] }).ok);
  const post = (id: string, text: string) =>
    chitti.log.append({
      type: "item.added",
      item: { kind: "bot", id, botId: "travel", at: Date.now(), harness: null, text },
    });
  post("trains", "Take the coastal train.");

  await page.goto(`${base}/b/travel`);
  const entry = page.getByLabel("Message travel", { exact: true });
  await entry.waitFor();
  await page.locator("#m-trains").waitFor();

  const row = page.locator('[data-chat="travel"]');
  const unread = row.locator("i.unread");
  const menuItem = async (name: string) => {
    await row.click({ button: "right" });
    await page.getByRole("menuitem", { name, exact: true }).click();
  };
  if (touch) await page.getByRole("button", { name: /^Back to chats/ }).click();
  else await page.locator('[data-chat="school"]').click();
  assert.equal(await unread.count(), 0);
  await row.click({ button: "right" });
  await shot("row-menu");
  await page.getByRole("menuitem", { name: "Mark as unread", exact: true }).click();
  await unread.waitFor();
  await shot("unread");
  await page.reload();
  await unread.waitFor();
  await menuItem("Mark as read");
  await unread.waitFor({ state: "detached" });
  await menuItem("Mark as unread");
  await row.click();
  await page.locator(".chat .tl").getByText("New", { exact: true }).waitFor();
  if (!touch) await unread.waitFor({ state: "detached" });

  await line(true);
  const notice = page.getByText("Can't reach the Mac. Retrying…");
  await notice.filter({ visible: true }).first().waitFor({ timeout: 20_000 });
  await entry.fill("Book the window seat");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const unsent = page.locator(".chat .unsent");
  await unsent.getByText("Not delivered yet").waitFor();
  assert.equal(await entry.inputValue(), "");
  await entry.fill("Never mind this one");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await unsent.nth(1).waitFor();
  await shot("offline");
  const inView = await page.evaluate(() => {
    const visible = [...document.querySelectorAll(".offline")].filter((node) => {
      const box = node.getBoundingClientRect();
      return box.width && document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)?.closest(".offline");
    });
    const box = document.querySelector(".hd .offline")?.getBoundingClientRect();
    const who = document.querySelector(".hd .who")!.getBoundingClientRect();
    return { rows: visible.length, clear: !box || box.top >= who.bottom - 1 };
  });
  assert.deepEqual(inView, { rows: 1, clear: true });
  await unsent.nth(1).getByRole("button", { name: "Delete" }).click();
  const backup = page.locator(".offline:visible a");
  assert.equal(await backup.getAttribute("href"), `${PUBLIC_ORIGIN}/b/travel`);
  await page.route("**/api/me", (route) =>
    route.fulfill({ status: 503, headers: { "x-chitti-mac": "unreachable" }, json: { error: "mac_unreachable" } }),
  );
  await page.locator(".offline:visible", { hasText: "Your Mac is off or asleep." }).waitFor();
  assert.equal(await backup.count(), 0);
  await shot("mac-off");
  await page.unroute("**/api/me");
  await line(false);
  await unsent.waitFor({ state: "detached", timeout: 40_000 });
  await notice.first().waitFor({ state: "detached" });
  assert.equal(said("Book the window seat"), 1);
  assert.equal(said("Never mind this one"), 0);

  await page.getByRole("button", { name: "travel: details" }).click();
  await page.getByRole("button", { name: "Start over", exact: true }).click();
  await page.getByRole("alertdialog", { name: "Start over with travel?" }).waitFor();
  await shot("start-over");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  assert.equal(chitti.log.state().bots.travel!.resetAt, undefined);
  await page.getByRole("button", { name: "Start over", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Start over", exact: true }).click();
  await page.locator(".chat").getByText("New conversation", { exact: true }).waitFor();
  assert(chitti.log.state().bots.travel!.resetAt);
  assert.equal(said("Book the window seat"), 1);
  if (touch) await page.locator(".bot-profile").waitFor({ state: "detached" });
  await shot("started-over");
});
