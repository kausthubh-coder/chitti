import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import type { ApprovalCard, RuleDraft } from "@chitti/core/protocol";
import { createChitti } from "../../apps/server/src/app.ts";
import { postCard } from "../../apps/server/src/cards/ledger.ts";
import { labComposio } from "../../apps/server/src/connections/labComposio.ts";
import { FakeHarness } from "../../apps/server/src/harness/fakeHarness.ts";
import { startHttp } from "../../apps/server/src/http/server.ts";
import { trustLocal } from "../../apps/server/src/http/whoIs.ts";
import { seedLab } from "../../apps/server/src/seed/lab.ts";

const [agentDevice, theme = "light", ...only] = process.argv.slice(2);
assert(agentDevice, "Pass the agent-device command that device_open printed.");
assert(theme === "light" || theme === "dark", "The look is light or dark.");
const look = theme === "dark" ? "Dark" : "Light";
const port = Number(process.env.PORT);
const out = resolve(".agents/reports/rules-android");
mkdirSync(out, { recursive: true });
const home = mkdtempSync(join(tmpdir(), "chitti-rules-android-"));
const base = `http://127.0.0.1:${port}`;

const typed = "You can submit job applications on LinkedIn without asking";
const read: Record<string, unknown> = {
  [typed]: {
    rule: { says: "does", botId: "inbox", kinds: ["submit"], where: { type: "domain", domain: "linkedin.com" } },
  },
  "You can pay for anything under $20": { problem: "Paying always asks. No rule can change that." },
};
const claude = Object.assign(new FakeHarness("claude", 10), {
  quick: async ({ text }: { text: string }) => JSON.stringify(read[(JSON.parse(text) as { text: string }).text]),
});
const chitti = createChitti({
  home,
  toolsBaseUrl: base,
  harnesses: { codex: new FakeHarness("codex", 10, 40), claude },
  sharedSkills: join(home, "skills"),
  accounts: labComposio(),
});
const { log } = chitti;
seedLab(log);
log.append({ type: "notifications.set", on: false });
for (const id of Object.keys(log.state().rules)) log.append({ type: "rule.removed", ruleId: id });
const server = startHttp({
  port,
  host: "127.0.0.1",
  webDist: resolve("apps/web/dist"),
  version: "test",
  chitti,
  whoIs: trustLocal,
});

const [command, ...given] = agentDevice.split(" ");
const run = promisify(execFile);
const phone = async (...args: string[]) => (await run(command!, [...given, ...args])).stdout;
const until = async (what: string, ready: () => boolean | Promise<boolean>) => {
  for (const end = Date.now() + 20_000; !(await ready()); await Bun.sleep(300)) assert(Date.now() < end, `No ${what}`);
};
const shows = (text: string) => until(text, async () => (await phone("snapshot")).includes(text));
const refOf = async (label: string) => {
  const lines = (await phone("snapshot", "-i")).split("\n");
  const line = lines.find((each) => each.includes(`"${label}"`)) ?? lines.find((each) => each.includes(`"${label}`));
  return line?.match(/@e\d+/)?.[0];
};
const find = async (label: string) => {
  let ref: string | undefined;
  await until(label, async () => {
    ref = await refOf(label);
    return ref !== undefined;
  });
  return ref!;
};
const press = async (label: string) => void (await phone("click", await find(label), "--settle"));
const arrived = async (text: string) => {
  await shows(text);
  await Bun.sleep(1500);
};
const fill = async (label: string, text: string) => void (await phone("fill", await find(label), text));
const shot = async (name: string) => {
  await Bun.sleep(500);
  await phone("screenshot", join(out, `${theme}-${name}.png`));
};
const open = (path: string) => phone("open", "dev.kausthubh.chitti", `chitti://${path}`);
const rules = () => Object.values(log.state().rules);
const add = (id: string, draft: RuleDraft, usedAt?: number) =>
  log.append({
    type: "rule.saved",
    rule: { ...draft, id, savedAt: Date.now() - 3 * 86_400_000, ...(usedAt ? { usedAt } : {}) },
  });

const steps: Record<string, () => Promise<void>> = {
  async add() {
    await open("settings/rules");
    await press("Add a rule");
    await fill("Say it in your own words", "You can pay for anything under $20");
    await press("Next");
    await shows("Paying always asks. No rule");
    assert.deepEqual(rules(), []);
    await fill("Say it in your own words", typed);
    await shot("1-say-it");
    await press("Next");
    await shows("inbox can submit forms on any linkedin.com page without asking");
    assert.deepEqual(rules(), [], "Nothing is saved before he taps Save.");
    await fill("Always", "it's a job application");
    await shot("2-new-rule");
    await press("Save");
    await until("the saved rule", () => rules()[0]?.when === "it's a job application");
  },
  async change() {
    add("asks", { says: "asks", botId: null, kinds: ["post"], where: { type: "anywhere" } });
    add(
      "gmail",
      { says: "does", botId: "inbox", kinds: ["send"], where: { type: "app", app: "gmail", account: "school" } },
      Date.now() - 86_400_000,
    );
    add("never", { says: "never", botId: "school", kinds: ["delete"], where: { type: "anywhere" } });
    await open("settings/rules");
    await shows("Every bot asks before posting anywhere");
    await shot("3-list");
    await press("inbox can send in Gmail (school) without asking");
    await press("Asks you");
    await shows("inbox asks before sending in Gmail (school)");
    await press("Where");
    await press("In Gmail");
    await shot("4-change");
    await press("Save");
    await until("the changed rule", () => {
      const { says, where } = log.state().rules.gmail!;
      return says === "asks" && where.type === "app" && !where.account;
    });
    await press("school can’t delete anywhere");
    await press("Remove this rule");
    await until("the removed rule", () => log.state().rules.never === undefined);
  },
  async places() {
    await open("settings/accounts?item=gmail%2Fschool");
    await shows("Who may use it");
    await phone("scroll", "down");
    await shows("With no rule, bots can read, draft and edit");
    await shot("5-account");
    await open("details/inbox");
    await shows("What it's for");
    await phone("scroll", "down");
    await shot("6-profile");
    await press("Rules");
    await shows("Just inbox");
    await shot("7-bot-rules");
  },
  async chat() {
    const application: ApprovalCard = {
      type: "approval",
      action: "submit",
      title: "Submit your application to Acme?",
      site: "https://jobs.lever.co",
      rows: [["Role", "Product Designer"]],
      confirm: "Allow once",
      decline: "Deny",
    };
    add("asks", { says: "asks", botId: null, kinds: ["post"], where: { type: "anywhere" } });
    await open("b/errands");
    await arrived("It's on your calendar");
    postCard(log, "errands", "apply", application, { kind: "none" });
    await arrived("Submit your application to Acme?");
    await press("Allow once");
    await shows("Always allow: errands can submit forms on jobs.lever.co");
    await shot("8-always-allow");
    await press("Change it first");
    await shows("Where, On jobs.lever.co");
    await press("Where");
    await press("On any lever.co page");
    await shows("errands can submit forms on any lever.co page without asking");
    await shot("9-always-change");
    await press("Save");
    await shows("Allowed from now on.");
    const draft: RuleDraft = {
      says: "does",
      botId: "errands",
      kinds: ["post"],
      where: { type: "domain", domain: "x.com" },
    };
    const said = "you can post on X without asking";
    postCard(
      log,
      "errands",
      "loosen",
      {
        type: "approval",
        action: "other",
        title: "errands can post on any x.com page without asking?",
        rows: [["You said", said]],
        ruleChange: { draft, said },
        confirm: "Save",
        decline: "No",
      },
      { kind: "none" },
    );
    await arrived("you can post on X without asking");
    await shot("10-rule-card");
    await press("Change it first");
    await shows("A stricter rule comes first: “Every bot asks before posting anywhere”");
    await shot("11-stricter");
    log.append({ type: "rule.removed", ruleId: "asks" });
    await fill("Always", "it's about Chitti");
    await press("Save");
    await until("the changed card rule", () => rules().some(({ when }) => when === "it's about Chitti"));
    const own = rules().filter(({ botId }) => botId === "errands");
    log.append({
      type: "item.added",
      item: {
        kind: "note",
        id: "listed",
        botId: "errands",
        at: Date.now(),
        text: "rules",
        rules: own.map(({ id }) => id),
      },
    });
    await shows("errands can post on any x.com page without asking, if it's about Chitti");
    await shot("12-list-in-chat");
    const saved = own[0]!;
    log.append({
      type: "item.added",
      item: {
        kind: "note",
        id: "grey",
        botId: "errands",
        at: Date.now(),
        text: "Saved from the chat",
        rule: { id: saved.id, undo: [] },
      },
    });
    await arrived("Saved from the chat");
    await press("Saved from the chat");
    await shows("Remove this rule");
    await press("Close");
  },
};

try {
  await phone("open", "dev.kausthubh.chitti", "--relaunch");
  await open("settings");
  await arrived("Connected");
  await phone("scroll", "down");
  await press(look);
  await until(`the ${theme} look`, async () =>
    (await phone("snapshot", "-i"))
      .split("\n")
      .some((line) => line.includes(`"${look}"`) && line.includes("[checked]")),
  );
  for (const [name, step] of Object.entries(steps)) {
    if (only.length && !only.includes(name)) continue;
    await step();
    console.log("ok", name);
  }
} catch (error) {
  await shot("failure");
  throw error;
} finally {
  server.stop(true);
  await chitti.close();
  rmSync(home, { recursive: true, force: true });
}
