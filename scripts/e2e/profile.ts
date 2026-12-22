import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { labComposio } from "../../apps/server/src/connections/labComposio.ts";
import { checkChat } from "./chat-fixture.ts";

const LONG = `${"Buy what he asks for and keep the receipt. ".repeat(200)}The last line stays.`;

await checkChat(
  "profile",
  async ({ chitti, page, base, shot }) => {
    const { log } = chitti;
    log.append({ type: "bot.updated", botId: "errands", patch: { job: LONG } });
    const bot = (id: string) => log.state().bots[id]?.bot;
    const before = structuredClone(log.state());
    const saved = async (check: () => void) => {
      for (const end = Date.now() + 4000; ; ) {
        try {
          return check();
        } catch (error) {
          if (Date.now() > end) throw error;
          await page.waitForTimeout(50);
        }
      }
    };
    const pane = (id: string) => page.getByRole("complementary", { name: `${id} details` });
    const profile = async (id: string) => {
      await page.goto(`${base}/b/${id}`);
      await page.getByRole("button", { name: `${id}: details`, exact: true }).click();
      await pane(id).waitFor();
      return pane(id);
    };
    const back = () => page.getByRole("button", { name: "Back", exact: true }).click();

    const errands = await profile("errands");
    await errands.getByRole("button", { name: /^What it's for/ }).click();
    const job = errands.getByRole("textbox", { name: "What it's for" });
    assert.equal(await job.inputValue(), LONG);
    await errands.getByText(`${LONG.length - 8000} over. Shorten it to save.`).waitFor();
    assert(await errands.getByRole("button", { name: "Done", exact: true }).isDisabled());
    await shot("long-job");
    await job.press("Escape");
    assert.equal(bot("errands")!.job, LONG);
    await errands.getByRole("button", { name: /^What it's for/ }).click();
    await job.fill("Buy what I ask for.\nKeep the receipt.");
    await errands.getByRole("button", { name: "Done", exact: true }).click();
    await saved(() => assert.equal(bot("errands")!.job, "Buy what I ask for.\nKeep the receipt."));

    const school = await profile("school");
    const button = (name: string | RegExp) => school.getByRole("button", { name, exact: typeof name === "string" });
    await shot("profile");
    await button("Edit").click();
    const sheet = page.getByRole("dialog", { name: "Face and name" });
    await sheet.getByRole("button", { name: "Graduation cap", exact: true }).click();
    await sheet.getByRole("button", { name: "purple", exact: true }).click();
    await shot("edit");
    await sheet.getByRole("button", { name: "Save", exact: true }).click();
    await sheet.waitFor({ state: "detached" });
    assert.equal(bot("school")!.accessory, "grad-cap");
    assert.equal(bot("school")!.color, "purple");
    await button("Edit").click();
    await sheet.getByRole("button", { name: "Nothing", exact: true }).click();
    await sheet.getByRole("button", { name: "Save", exact: true }).click();
    await sheet.waitFor({ state: "detached" });
    assert.equal(bot("school")!.accessory ?? null, null);

    await button(/^Voice/).click();
    await button("Vale").click();
    await saved(() => assert.equal(bot("school")!.voiceSettings?.voice, "vale"));
    assert.equal(bot("inbox")!.voiceSettings, undefined);
    await back();
    assert(await button(/^Voice/).evaluate((el) => el === document.activeElement));

    const tells = school.getByRole("switch", { name: /^Tell me when it finishes/ });
    await tells.click();
    await saved(() => assert.equal(bot("school")!.tellsWhenDone, false));

    await button(/^Can use/).click();
    await shot("can-use");
    await school.getByRole("combobox", { name: "Save files", exact: true }).selectOption({ label: "Does it" });
    await saved(() => assert.equal(bot("school")!.screenAccess?.downloads, "allow"));
    await button("Give it something else").click();
    const give = page.getByRole("dialog", { name: "Give school something else" });
    await shot("give");
    await give.getByRole("button", { name: "Add T3 Code", exact: true }).click();
    await saved(() => assert(bot("school")!.apps.includes("plugin.t3")));
    assert.equal(log.state().plugins.t3, true);
    await give.getByRole("button", { name: "Close", exact: true }).click();
    await button(/^T3 Code/).click();
    await shot("t3-code");
    await school.getByRole("combobox", { name: "Start a coding thread" }).selectOption({ label: "Does it" });
    await saved(() => assert.equal(bot("school")!.coding?.unasked, true));
    await button("Take it away from school").click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Take away", exact: true }).click();
    await saved(() => assert(!bot("school")!.apps.includes("plugin.t3")));
    assert.deepEqual(bot("school")!.apps, before.bots.school!.bot.apps);

    await button("Add a skill").click();
    await school.getByRole("searchbox", { name: "Search skills" }).fill("course");
    await button(/course check/i).click();
    await page
      .getByRole("dialog", { name: /course check/i })
      .getByRole("button", { name: "Add skill", exact: true })
      .click();
    await saved(() => assert.deepEqual(bot("school")!.skills, ["course-check"]));
    await back();
    await button(/course check/i).click();
    await button("Take this skill away").click();
    await saved(() => assert.deepEqual(bot("school")!.skills, []));

    assert.deepEqual(log.state().rules, before.rules);
    assert.deepEqual(log.state().bots.inbox!.bot, before.bots.inbox!.bot);

    const infra = await profile("infra");
    await infra.getByRole("button", { name: /^Renewals/ }).click();
    await shot("routine");
    await infra.getByRole("button", { name: "Pause", exact: true }).click();
    const renewals = () => Object.values(log.state().routines).find(({ title }) => title === "Renewals");
    await saved(() => assert.equal(renewals()!.enabled, false));
    await back();
    await infra.getByText(/^Paused · /).waitFor();
    await infra.getByRole("button", { name: "Add a routine", exact: true }).click();
    assert.equal(await page.getByLabel("Message infra", { exact: true }).inputValue(), "Set up a routine to ");

    const research = await profile("research");
    await research.getByRole("button", { name: "Start over", exact: true }).click();
    await page.getByRole("alertdialog", { name: "Start over with research?" }).waitFor();
    await page.keyboard.press("Escape");
    await research.getByRole("button", { name: "Delete research", exact: true }).click();
    await shot("delete");
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
    await page.waitForURL((url) => url.pathname !== "/b/research");
    await saved(() => assert.equal(bot("research"), undefined));
  },
  {
    with: (home) => {
      const skill = join(home, "skills", "course-check");
      mkdirSync(skill, { recursive: true });
      writeFileSync(
        join(skill, "SKILL.md"),
        "---\nname: course-check\ndescription: Read course updates.\n---\nCheck dates.",
      );
      return { accounts: labComposio() };
    },
  },
);
