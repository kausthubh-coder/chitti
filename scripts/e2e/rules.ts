import assert from "node:assert/strict";
import type { ApprovalCard, CardClose, RuleDraft } from "@chitti/core/protocol";
import type { Locator } from "playwright-core";
import { postCard } from "../../apps/server/src/cards/ledger.ts";
import { labComposio } from "../../apps/server/src/connections/labComposio.ts";
import { FakeHarness } from "../../apps/server/src/harness/fakeHarness.ts";
import { checkChat } from "./chat-fixture.ts";

const read: Record<string, unknown> = {
  "You can submit job applications on LinkedIn without asking": {
    rule: { says: "does", botId: "inbox", kinds: ["submit"], where: { type: "domain", domain: "linkedin.com" } },
  },
  "You can pay for anything under $20": { problem: "Paying always asks. No rule can change that." },
};
const claude = () =>
  Object.assign(new FakeHarness("claude", 10), {
    quick: async ({ text }: { text: string }) => JSON.stringify(read[(JSON.parse(text) as { text: string }).text]),
  });

const application: ApprovalCard = {
  type: "approval",
  action: "submit",
  title: "Submit your application to Acme?",
  site: "https://jobs.lever.co",
  rows: [["Role", "Product Designer"]],
  confirm: "Allow once",
  decline: "Deny",
};

await checkChat(
  "rules",
  async ({ chitti, page, base, shot }) => {
    const { log } = chitti;
    const dialog = page.getByRole("dialog");
    const button = (name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" });
    const rules = () => Object.values(log.state().rules);
    const settle = async (check: () => void) => {
      for (const end = Date.now() + 5000; ; await page.waitForTimeout(50)) {
        try {
          return check();
        } catch (error) {
          if (Date.now() > end) throw error;
        }
      }
    };
    const center = async (card: Locator) => {
      await card.evaluate((node) => node.scrollIntoView({ block: "center" }));
      await page.waitForTimeout(400);
    };
    const save = async () => {
      await dialog.getByRole("button", { name: "Save" }).click();
      await dialog.waitFor({ state: "detached" });
    };
    const add = (id: string, draft: RuleDraft, more: { usedAt?: number } = {}) =>
      log.append({ type: "rule.saved", rule: { ...draft, id, savedAt: Date.now() - 3 * 86_400_000, ...more } });
    for (const { id } of rules()) log.append({ type: "rule.removed", ruleId: id });

    await page.goto(`${base}/rules`);
    await button("Add a rule").waitFor();
    await shot("1-empty");

    await button("Add a rule").click();
    await dialog.getByRole("textbox").fill("You can pay for anything under $20");
    await dialog.getByRole("button", { name: "Next" }).click();
    await dialog.getByText("Paying always asks").waitFor();
    assert.deepEqual(rules(), []);
    await dialog.getByRole("textbox").fill("You can submit job applications on LinkedIn without asking");
    await shot("2-say-it");
    await dialog.getByRole("button", { name: "Next" }).click();
    await dialog.getByText("inbox can submit forms on any linkedin.com page without asking").waitFor();
    assert.deepEqual(rules(), [], "Nothing is saved before he taps Save.");
    await dialog.getByLabel("Only if").fill("it's a job application");
    await shot("3-new-rule");
    await save();
    await settle(() => assert.equal(rules()[0]?.when, "it's a job application"));

    add("asks", { says: "asks", botId: null, kinds: ["post"], where: { type: "anywhere" } });
    add(
      "gmail",
      { says: "does", botId: "inbox", kinds: ["send"], where: { type: "app", app: "gmail", account: "school" } },
      { usedAt: Date.now() - 86_400_000 },
    );
    add("never", { says: "never", botId: "school", kinds: ["delete"], where: { type: "anywhere" } });
    await button(/^Every bot asks before posting anywhere/).waitFor();
    await shot("4-list");

    await button(/^inbox can send in Gmail \(school\) without asking/).click();
    await dialog.getByRole("radio", { name: "Asks you" }).check({ force: true });
    await dialog.getByText("inbox asks before sending in Gmail (school)", { exact: true }).waitFor();
    await dialog.getByLabel("Where").selectOption({ label: "In Gmail" });
    await shot("5-change");
    await save();
    await settle(() => {
      const { says, where } = log.state().rules.gmail!;
      assert.deepEqual([says, where], ["asks", { type: "app", app: "gmail" }]);
    });
    await button(/^school can’t delete anywhere/).click();
    await dialog.getByRole("button", { name: "Remove this rule" }).click();
    await settle(() => assert.equal(log.state().rules.never, undefined));

    await page.goto(`${base}/accounts/${encodeURIComponent("gmail/school")}`);
    await button(/^inbox asks before sending in Gmail/).waitFor();
    await page.getByText("With no rule, bots can read, draft and edit on their own.").scrollIntoViewIfNeeded();
    await shot("6-account");

    await page.goto(`${base}/b/inbox`);
    await button(/inbox/).first().waitFor();
    await page.locator(".chead button, header button").filter({ hasText: "inbox" }).first().click();
    const pane = page.getByRole("complementary", { name: "inbox details" });
    await pane.getByRole("button", { name: /^Rules/ }).scrollIntoViewIfNeeded();
    await shot("7-profile");
    await pane.getByRole("button", { name: /^Rules/ }).click();
    await pane.getByText("Just inbox").waitFor();
    await page.waitForTimeout(300);
    await shot("8-bot-rules");

    await page.goto(`${base}/b/inbox`);
    postCard(log, "inbox", "apply", application, { kind: "none" });
    const card = page.locator("#request-apply");
    await card.getByRole("button", { name: "Allow once" }).click();
    await card.getByRole("button", { name: /^Always allow: inbox can submit forms on jobs\.lever\.co/ }).waitFor();
    await center(card);
    await shot("9-always-allow");
    await card.getByRole("button", { name: "Change it first" }).click();
    await dialog.getByText("inbox can submit forms on jobs.lever.co without asking", { exact: true }).waitFor();
    assert.equal(
      await dialog.getByLabel("Where").locator("option:checked").textContent(),
      "On jobs.lever.co",
      "The sheet opens with exactly the rule the card offered.",
    );
    await dialog.getByLabel("Where").selectOption({ label: "On any lever.co page" });
    await shot("10-always-change");
    await save();
    await settle(() =>
      assert(
        rules().some(({ where }) => where.type === "domain" && where.domain === "lever.co"),
        "The wider place.",
      ),
    );

    const draft: RuleDraft = {
      says: "does",
      botId: "inbox",
      kinds: ["post"],
      where: { type: "domain", domain: "x.com" },
    };
    const said = "you can post on X without asking";
    postCard(
      log,
      "inbox",
      "loosen",
      {
        type: "approval",
        action: "other",
        title: "inbox can post on any x.com page without asking?",
        rows: [["You said", said]],
        ruleChange: { draft, said },
        confirm: "Save",
        decline: "No",
      },
      { kind: "none" },
    );
    const loosen = page.locator("#request-loosen");
    await loosen.getByRole("button", { name: "Change it first" }).waitFor();
    await center(loosen);
    await shot("11-rule-card");
    await loosen.getByRole("button", { name: "Change it first" }).click();
    await dialog.getByText("inbox can post on any x.com page without asking", { exact: true }).waitFor();
    await dialog.getByText("A stricter rule comes first: “Every bot asks before posting anywhere”").waitFor();
    assert(await dialog.getByRole("button", { name: "Save" }).isDisabled());
    log.append({ type: "rule.removed", ruleId: "asks" });
    await dialog.getByLabel("Only if").fill("it's about Chitti");
    await save();
    await settle(() => assert(rules().some(({ when }) => when === "it's about Chitti")));

    const shown = rules().filter(({ botId }) => botId === "inbox");
    log.append(
      {
        type: "item.added",
        item: {
          kind: "note",
          id: "listed",
          botId: "inbox",
          at: Date.now(),
          text: "rules",
          rules: shown.map(({ id }) => id),
        },
      },
      {
        type: "item.added",
        item: {
          kind: "bot",
          id: "after",
          botId: "inbox",
          at: Date.now(),
          harness: "claude",
          text: "Paying and merging code always ask, whatever the rules say.",
        },
      },
    );
    await page.locator(".rulelist").getByRole("button").first().waitFor();
    await page.locator(".rulelist").scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    await shot("12-list-in-chat");
    const close: CardClose | null = log.state().cards.loosen!.close;
    assert.equal(close?.answer?.type, "approve");
  },
  {
    with: () => ({ accounts: labComposio(), harnesses: { codex: new FakeHarness("codex", 10, 40), claude: claude() } }),
  },
);
