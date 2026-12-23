import assert from "node:assert/strict";
import { decide } from "@chitti/core/rules.logic";
import { postCard, postStep } from "../../apps/server/src/cards/ledger.ts";
import { checkChat } from "./chat-fixture.ts";

await checkChat("job-accounts", async ({ chitti, page, base, shot }) => {
  const { log } = chitti;
  const allowed = () =>
    decide(log.state(), {
      botId: "school",
      kinds: ["account"],
      place: { site: "https://halden.wd5.myworkdayjobs.com" },
      origin: { type: "chat" },
      jobAccounts: log.state().bots.school!.bot.screenAccess?.jobAccounts !== false,
    }).says;
  const saved = async (check: () => boolean) => {
    for (const end = Date.now() + 4000; !check(); await page.waitForTimeout(50)) assert(Date.now() < end, `${check}`);
  };
  await page.goto(`${base}/b/school`);
  await page.getByRole("button", { name: "school: details", exact: true }).click();
  const school = page.getByRole("complementary", { name: "school details" });
  await school.getByRole("button", { name: /^Can use/ }).click();
  const control = school.getByRole("combobox", { name: "Create accounts on job sites", exact: true });
  await control.scrollIntoViewIfNeeded();
  await school.getByText("Saves logins in 1Password").waitFor();
  assert.equal(allowed(), "does");
  await shot("on");
  await control.selectOption({ label: "Off" });
  await school.getByText("Asks you before each one").waitFor();
  await saved(() => log.state().bots.school!.bot.screenAccess?.jobAccounts === false);
  assert.equal(allowed(), "asks");
  await shot("off");
  await control.selectOption({ label: "On" });
  await saved(() => log.state().bots.school!.bot.screenAccess?.jobAccounts === undefined);

  postCard(
    log,
    "school",
    crypto.randomUUID(),
    {
      type: "approval",
      action: "other",
      title: "Create an account on jobs.example.test?",
      rows: [
        ["Email", "rowan.vale@example.test"],
        ["Password", "Chitti makes it and saves it in your 1Password"],
      ],
      confirm: "Create account",
      decline: "Don't",
    },
    { kind: "tool" },
  );
  postStep(
    log,
    "school",
    crypto.randomUUID(),
    { type: "blocked", reason: "Tessel wants a security check before it shows the form.", screen: "tab", target: null },
    { kind: "message", waiting: ["Tessel", "Tessel Labs"] },
  );
  await page.goto(`${base}/b/school`);
  await page.getByText("This is for Tessel and Tessel Labs. school goes on with everything else.").waitFor();
  await page.getByText("Create an account on jobs.example.test?").first().waitFor();
  await shot("cards");
});
