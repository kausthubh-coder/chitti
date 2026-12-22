import assert from "node:assert/strict";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { botFolder } from "../../apps/server/src/bots/folders.ts";
import { checkChat, PUBLIC_ORIGIN } from "./chat-fixture.ts";

const FIXTURES = resolve("apps/server/src/pages/fixtures");
const HIDDEN = "recruiter said keep this quiet";

await checkChat(
  "share-page",
  async ({ chitti, page, home, base, shot, touch }) => {
    const { log } = chitti;
    const folder = botFolder(home, "research");
    for (const name of ["applications.html", "applications.json"]) cpSync(join(FIXTURES, name), join(folder, name));
    const file = join(folder, "applications.json");
    const facts = JSON.parse(readFileSync(file, "utf8")) as { applications: Record<string, string>[] };
    facts.applications[0]!.private = HIDDEN;
    writeFileSync(file, JSON.stringify(facts));
    const html = join(folder, "applications.html");
    writeFileSync(
      html,
      `${readFileSync(html, "utf8")}<!-- ${HIDDEN} --><p style="display:none">${HIDDEN}</p><p style="position:absolute;left:-9999px">${HIDDEN}</p><p title="${HIDDEN}" data-note="${HIDDEN}">Seen by all</p><div style="height:20px;overflow:auto"><p>First line</p><p>Below the fold</p></div>`,
    );
    const save = async (title: string) => {
      const { url, token } = chitti.gateway.endpoint("research", "manager");
      const response = await chitti.gateway.handle(
        new Request(url, {
          method: "POST",
          headers: { authorization: `Bearer ${token}` },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name: "save_page", arguments: { title, html: "applications.html", data: "applications.json" } },
          }),
        }),
      );
      assert(response.ok);
    };
    await save("Job applications");
    const saved = () => Object.values(log.state().pages ?? {})[0]!;
    const openPage = async () => {
      await page.goto(`${base}/b/research/live/${saved().id}`);
      await page.frameLocator(".liveframes iframe[data-shown]").getByText("Bosch").waitFor();
    };
    const menu = async (item: string) => {
      await page.getByRole("button", { name: "Page options" }).click();
      await page.waitForTimeout(200);
      await page.getByRole("button", { name: item }).click();
    };

    await openPage();
    await page.getByRole("button", { name: "Page options" }).click();
    await shot("1-menu");
    await page.getByRole("button", { name: "Share publicly" }).click();
    const ask = page.locator(".cwhole");
    await ask.waitFor();
    if (touch) await page.waitForURL(`${base}/b/research`);
    await ask.locator("img").evaluate((img: HTMLImageElement) => img.decode());
    await ask.scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    await shot("2-card");
    assert.equal(saved().share, undefined);
    const waiting = Object.values(log.state().cards).find((c) => c.card.type === "approval" && c.card.wholeShot)!;
    assert.equal(
      await page
        .getByText("Always allow this")
        .and(page.locator(`#request-${waiting.id} *`))
        .count(),
      0,
    );

    await page.getByRole("button", { name: "Make it public" }).click();
    await page.getByText("“Job applications” is public").waitFor();
    await page.waitForTimeout(400);
    await shot("3-public");
    const { url } = saved().share!;
    assert(url.startsWith(`${PUBLIC_ORIGIN}/p/`));

    writeFileSync(file, JSON.stringify({ ...facts, applications: [] }));
    await save("Job applications");
    const visitor = await page
      .context()
      .browser()!
      .newContext({
        viewport: page.viewportSize(),
        colorScheme: await page.evaluate(() => (matchMedia("(prefers-color-scheme:dark)").matches ? "dark" : "light")),
      });
    const outside = await visitor.newPage();
    const local = `${base}${new URL(url).pathname}`;
    const answered = await outside.goto(local);
    const source = await answered!.text();
    assert(!source.includes(HIDDEN), "The copy holds nothing he couldn't see.");
    assert(!source.includes("<script"), "The copy runs nothing.");
    for (const words of ["Bosch", "Seen by all", "Below the fold"]) await outside.getByText(words).waitFor();
    assert.equal(await outside.getByText("A copy from today").count(), 1);
    await outside.screenshot({
      path: resolve(
        ".agents/reports/grok-runtime/share-page",
        `${process.argv[2] ?? "chrome"}-${await page.evaluate(() => document.documentElement.dataset.theme ?? "")}-${page.viewportSize()!.width}-4-visitor.png`,
      ),
    });

    await page.goto(`${base}/b/research/live/${saved().id}`);
    await page.getByText("Public", { exact: true }).waitFor();
    await shot("5-shared");
    await menu("Stop sharing");
    await page.getByText("Public", { exact: true }).waitFor({ state: "detached" });
    assert.equal((await outside.goto(local))!.status(), 404);
    await outside.getByText("This page isn't shared anymore").waitFor();
    await visitor.close();

    writeFileSync(html, "<p>Door code: 4821</p>");
    await save("Job applications");
    await page.goto(`${base}/b/research/live/${saved().id}`);
    await menu("Share publicly");
    await page.getByRole("alertdialog").getByText("password, code, key or card number").waitFor();
    await page.waitForTimeout(300);
    await shot("6-refused");
  },
  { with: () => ({ webhookOrigin: PUBLIC_ORIGIN }) },
);
