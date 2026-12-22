import assert from "node:assert/strict";
import { cpSync } from "node:fs";
import { join, resolve } from "node:path";
import { botFolder } from "../../apps/server/src/bots/folders.ts";
import { checkChat } from "./chat-fixture.ts";

const FIXTURES = resolve("apps/server/src/pages/fixtures");

await checkChat("pages", async ({ chitti, page, home, base, shot }) => {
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

  await page.goto(`${base}/chittiVersion.txt`).catch(() => {});
  await page.evaluate(() => {
    const heard: unknown[] = [];
    Object.assign(window, { heard });
    addEventListener("message", (event) => heard.push(event.data));
  });
  await page.evaluate((id) => {
    const frame = document.createElement("iframe");
    frame.src = `/api/pages/${id}`;
    frame.style.cssText = "position:fixed;inset:0;width:100%;height:100%;border:0;z-index:99999";
    document.body.replaceChildren(frame);
  }, saved.id);
  const heard = () => page.evaluate(() => (window as unknown as { heard: { type: string }[] }).heard);
  const post = (message: Record<string, unknown>) =>
    page.evaluate((sent) => {
      document.querySelector("iframe")!.contentWindow!.postMessage({ chitti: 1, ...sent }, "*");
    }, message);
  const live = page.frameLocator("iframe");
  await live.getByText("Bosch").waitFor();
  assert.deepEqual(
    (await heard()).map(({ type }) => type),
    ["ready"],
  );
  assert.equal(await live.getByText("Updated today").count(), 1);
  const inside = page.frames().find((frame) => frame.url().includes("/api/pages/"))!;
  assert.equal(
    await inside.evaluate(async () => {
      const reached = [];
      if (
        await fetch("/api/notices").then(
          () => true,
          () => false,
        )
      )
        reached.push("the API");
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
  assert.equal(
    await inside.evaluate(() => document.fonts.ready.then(() => document.fonts.check('15px "Inter Variable"'))),
    true,
  );

  await inside.evaluate(() =>
    addEventListener("pointermove", () => document.documentElement.toggleAttribute("data-reached", true)),
  );
  for (let y = 100; !(await live.locator("html[data-reached]").count()); y = 100 + ((y + 7) % 90)) {
    await page.mouse.move(150, y);
    await page.waitForTimeout(30);
  }
  await live.getByText("Red Hat").click();
  assert.equal((await heard()).length, 1, "Nothing is selected before the page is open for changes.");
  await post({ picking: true });
  await live.locator("html[data-picking]").waitFor();
  await live.getByText("Cisco").click();
  await page.waitForFunction(() => (window as unknown as { heard: unknown[] }).heard.length > 1);
  const picked = (await heard()).at(-1) as unknown as { part: { name: string; text: string } };
  assert.equal(picked.part?.name, "Applications", JSON.stringify(await heard()));
  assert.match(picked.part.text, /^Bosch Software Engineering Needs you LinkedIn/);
  await shot("1-picked");
  await live.locator('[data-part="Need you"]').click();
  await page.waitForTimeout(100);
  assert.equal(((await heard()).at(-1) as unknown as { part: { name: string } }).part.name, "Need you");
  await live.locator('[data-part="Need you"]').press("Escape");
  await page.waitForTimeout(100);
  assert.equal(((await heard()).at(-1) as unknown as { part: null }).part, null);
  await post({ status: "Updating…" });
  await live.getByText("Updating…").waitFor();
  await shot("2-updating");
});
