import assert from "node:assert/strict";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { botFolder } from "../../apps/server/src/bots/folders.ts";
import { checkChat } from "./chat-fixture.ts";

const FIXTURES = resolve("apps/server/src/pages/fixtures");

await checkChat("pages", async ({ chitti, page, home, base, shot, touch }) => {
  const { log } = chitti;
  const { url, token } = chitti.gateway.endpoint("research", "manager");
  const save = async (input: Record<string, unknown>) => {
    const response = await chitti.gateway.handle(
      new Request(url, {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "save_page", arguments: input },
        }),
      }),
    );
    const { result } = (await response.json()) as { result: { isError?: boolean; content: { text: string }[] } };
    assert(!result.isError, result.content[0]!.text);
  };
  const folder = botFolder(home, "research");
  for (const name of ["applications.html", "applications.json"]) cpSync(join(FIXTURES, name), join(folder, name));
  await save({ title: "Job applications", html: "applications.html", data: "applications.json" });
  const saved = Object.values(log.state().pages ?? {})[0]!;

  const item = () => log.state().bots.research!.items;
  await page.goto(`${base}/b/research`);
  const card = page.locator(".livecard");
  await card.scrollIntoViewIfNeeded();
  await page.frameLocator(".livecard iframe").getByText("Bosch").waitFor();
  await page.waitForTimeout(400);
  await shot("1-card");
  await card.click();
  await page.waitForURL(`${base}/b/research/live/${saved.id}`);
  const live = page.frameLocator(".liveframes iframe[data-shown]");
  await live.getByText("Bosch").waitFor();
  await live.locator("html[data-picking]").waitFor();
  assert.equal(await live.getByText("Updated today").count(), 1);

  const inside = page.frames().findLast((frame) => frame.url().includes(`/api/pages/${saved.id}`))!;
  assert.equal(
    await inside.evaluate(async () => {
      const reached = [];
      const answered = await fetch("/api/notices").then(
        () => true,
        () => false,
      );
      if (answered) reached.push("the API");
      try {
        if (document.cookie !== undefined) reached.push("cookies");
      } catch {}
      try {
        if (parent.document) reached.push("Chitti");
      } catch {}
      return reached.join();
    }),
    "",
  );
  await page.waitForTimeout(500);
  await shot("2-open");

  await live.getByText("Cisco").click();
  const chip = page.getByRole("button", { name: "Remove Applications" }).last();
  await chip.waitFor();
  await shot("3-picked");
  await chip.click();
  await live.locator("[data-chitti-part]").waitFor({ state: "detached" });
  await live.locator('[data-part="Need you"]').click();
  await page.getByRole("button", { name: "Remove Need you" }).last().waitFor();
  await live.getByText("SAS").click();
  await chip.waitFor();
  const box = page.getByRole("textbox", { name: "Message research" }).last();
  await box.fill("Put the ones that need me first");
  await page.getByRole("button", { name: "Send" }).last().click();
  await live.locator("[data-chitti-part]").waitFor({ state: "detached" });
  await page.waitForFunction(() => !document.querySelector(".rp"));
  const sent = item().findLast((entry) => entry.kind === "user");
  assert(sent?.kind === "user");
  assert.equal(sent.text, "Put the ones that need me first");
  assert.equal(sent.part?.name, "Applications");
  for (const end = Date.now() + 5000; ; await page.waitForTimeout(50)) {
    const heard = item().findLast((entry) => entry.kind === "bot");
    if (heard?.kind === "bot" && heard.text.includes('the part "Applications" of your page "Job applications"')) break;
    assert(Date.now() < end, "The bot never heard which part he meant.");
  }

  const file = join(folder, "applications.json");
  const facts = JSON.parse(readFileSync(file, "utf8")) as { applications: { status: string }[] };
  facts.applications[4]!.status = "Offer";
  writeFileSync(file, JSON.stringify(facts));
  await save({ title: "Job applications", html: "applications.html", data: "applications.json" });
  await live.getByText("Offer").waitFor();
  await page.waitForFunction(() => document.querySelectorAll(".liveframes iframe").length === 1);
  await page.waitForTimeout(300);
  await shot("4-redrawn");

  await live.getByText("Applied").last().waitFor();
  assert(
    await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>(".livebar button")].every((button) => {
        const { x, y, width, height } = button.getBoundingClientRect();
        return button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
      }),
    ),
    "Nothing covers the page's own buttons.",
  );
  if (touch) await page.getByRole("button", { name: "Back to the chat" }).click();
  else await page.getByRole("button", { name: "Close the page" }).click();
  await page.waitForURL(`${base}/b/research`);
  await page.locator(".partof").last().waitFor();
  await page.waitForTimeout(400);
  await shot("5-chat");

  await page.goto(`${base}/`);
  await page.getByRole("button", { name: /^Needs you/ }).click();
  await page.waitForURL(`${base}/needs`);
  await page.getByRole("heading", { name: "Needs you" }).waitFor();
  await page.waitForTimeout(400);
  await shot("6-needs-you");
  const asked = Object.values(log.state().cards).find((c) => c.status === "open" && c.card.type === "question")!;
  assert(asked.card.type === "question");
  const answer = page.locator(`#request-${asked.id}`).getByRole("button").first();
  await answer.click();
  await page.locator(`#request-${asked.id}`).waitFor({ state: "detached" });
  assert.equal(log.state().cards[asked.id]!.status, "answered");

  if (touch) {
    await page.goto(`${base}/b/research/live/${saved.id}`);
    await live.getByText("Bosch").waitFor();
    await page.getByRole("button", { name: "Call research" }).last().click();
    await page.locator(".callbar").click();
    await page.waitForURL(`${base}/b/research`);
  }
  await page.goto(`${base}/b/research/live/${saved.id}`);
  await live.getByText("Bosch").waitFor();
  await page.getByRole("button", { name: "Page options" }).click();
  await page.waitForTimeout(200);
  await page.getByRole("button", { name: "Remove page" }).click();
  await page.waitForTimeout(300);
  await shot("7-remove");
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await page.waitForURL(`${base}/b/research`);
  assert.deepEqual(log.state().pages, {});
  await page.getByText("The page “Job applications” was removed.").waitFor();
});
