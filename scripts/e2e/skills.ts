import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkChat } from "./chat-fixture.ts";

const KEY = "会議-ノート";
const TITLE = "తరగతి గమనికలు";

await checkChat(
  "skills",
  async ({ chitti, home, page, base, shot }) => {
    const folder = join(home, "skills", KEY);
    const bot = () => chitti.log.state().bots.errands!.bot;
    const before = structuredClone(bot());
    const listing = await (await fetch(`${base}/api/skills/review?name=${encodeURIComponent(KEY)}`)).text();
    assert(!listing.includes("Private"));

    const canUse = async (view = page) => {
      await view.goto(`${base}/b/errands`);
      await view.getByRole("button", { name: "errands: details", exact: true }).click();
      const pane = view.getByRole("complementary", { name: "errands details" });
      await pane.getByRole("button", { name: /^Can use/ }).click();
      return pane;
    };
    const pane = await canUse();
    await pane.getByRole("button", { name: "Add a skill" }).click();
    await pane.getByRole("searchbox", { name: "Search skills" }).fill("会議 ノート");
    const found = pane.getByRole("button", { name: /Make a meeting note/ });
    await found.click();
    const review = page.getByRole("dialog");
    const add = review.getByRole("button", { name: "Add skill", exact: true });
    await review.getByText("reference/notes.txt", { exact: true }).waitFor();
    await shot("review");
    assert.deepEqual(bot().skills, before.skills);

    writeFileSync(join(folder, "second.md"), "Edited after review");
    await add.click();
    await review.getByText(/skill files changed/).waitFor();
    assert.deepEqual(bot().skills, before.skills);
    await shot("changed");
    await review.getByRole("button", { name: "Close", exact: true }).click();
    await found.click();
    await review.getByText("second.md", { exact: true }).waitFor();
    await add.click();
    await review.waitFor({ state: "detached" });
    assert.deepEqual(bot().skills, [...before.skills, KEY]);
    assert.deepEqual(bot().apps, before.apps);

    const other = await page.context().newPage();
    const open = async (view: typeof page) => {
      const list = await canUse(view);
      await list.getByRole("button", { name: /会議/ }).click();
      return view.getByRole("textbox", { name: "Name in the chat" });
    };
    const mine = await open(page);
    const stale = await open(other);
    await mine.fill(TITLE);
    await mine.press("Enter");
    while (!bot().skillTitles?.some((t) => t.name === KEY && t.title === TITLE)) await Bun.sleep(25);
    await stale.focus();
    await stale.blur();
    await stale.fill("Old edit");
    await stale.press("Enter");
    await other.getByText(/renamed elsewhere/).waitFor();
    assert.equal(bot().skillTitles?.find((t) => t.name === KEY)?.title, TITLE);
    await other.close();
    await shot("renamed");

    writeFileSync(join(folder, "SKILL.md"), "---\ndescription: Updated fixture.\n---\nEdited instructions");
    await (await canUse()).getByRole("button", { name: new RegExp(TITLE) }).click();
    await pane.getByText("Updated fixture.").waitFor();

    await page.goto(`${base}/b/errands`);
    const message = page.getByLabel("Message errands", { exact: true });
    await message.fill("/会議");
    await page.getByRole("option").filter({ hasText: KEY }).click();
    assert.equal((await message.inputValue()).trim(), `/${KEY}`);
    await message.fill("");

    await (await canUse()).getByRole("button", { name: new RegExp(TITLE) }).click();
    await pane.getByRole("button", { name: "Take this skill away" }).click();
    while (bot().skills.includes(KEY)) await Bun.sleep(25);
    assert.deepEqual(bot().skills, before.skills);
    assert(!bot().skillTitles?.some((t) => t.name === KEY));
  },
  {
    with: (home) => {
      const folder = join(home, "skills", KEY);
      mkdirSync(join(folder, "reference"), { recursive: true });
      writeFileSync(join(folder, "SKILL.md"), "---\ndescription: Make a meeting note.\n---\nPrivate instructions");
      writeFileSync(join(folder, "reference", "notes.txt"), "Private text");
      return {};
    },
  },
);
