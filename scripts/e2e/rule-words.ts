import assert from "node:assert/strict";
import type { AppEvent, RuleDraft } from "@chitti/core/protocol";
import { sentenceIn } from "@chitti/core/ruleEdit.logic";
import { applyEvent, emptyState } from "@chitti/core/state.logic";
import { ruleFromWords } from "../../apps/server/src/approvals/ruleWords.ts";
import { ClaudeHarness } from "../../apps/server/src/harness/claude/claudeHarness.ts";

assert(process.env.CHITTI_HARNESS === "real", "Use CHITTI_HARNESS=real: this asks the real small model.");
const claude = new ClaudeHarness(() => {}, null, process.env.E2E_CLAUDE_FOLDER ?? null);
const times = Number(process.argv[2] ?? 1);

const state = ["jobs", "inbox", "school"].reduce(
  (now, id, at) =>
    applyEvent(now, {
      type: "bot.created",
      bot: { id, color: "teal", blob: 0, job: "", task: "", apps: [], skills: [], createdAt: 0 },
      seq: at + 1,
      at: 0,
    } as AppEvent),
  emptyState(),
);

type Case = { text: string; botId?: string; is: Partial<RuleDraft> | "problem"; when?: boolean };
const linkedin = { type: "domain", domain: "linkedin.com" } as const;
const cases: Case[] = [
  {
    text: "You can submit job applications on LinkedIn without asking",
    botId: "jobs",
    is: { says: "does", botId: "jobs", kinds: ["submit"], where: linkedin },
  },
  {
    text: "you can submit job applications without asking",
    botId: "jobs",
    is: { says: "does", botId: "jobs", kinds: ["submit"], where: { type: "anywhere" } },
    when: true,
  },
  {
    text: "Always ask me before you post on LinkedIn",
    is: { says: "asks", botId: null, kinds: ["post"], where: linkedin },
  },
  {
    text: "inbox can send emails from Gmail without asking",
    is: { says: "does", botId: "inbox", kinds: ["send"], where: { type: "app", app: "gmail" } },
  },
  {
    text: "never delete anything",
    botId: "school",
    is: { says: "never", botId: "school", kinds: ["delete"], where: { type: "anywhere" } },
  },
  {
    text: "every bot has to ask before sending an email in gmail",
    botId: "school",
    is: { says: "asks", botId: null, kinds: ["send"], where: { type: "app", app: "gmail" } },
  },
  {
    text: "you can submit job applications without asking, also in your routines",
    botId: "jobs",
    is: { says: "does", botId: "jobs", kinds: ["submit"], inRoutines: true },
    when: true,
  },
  { text: "You can pay for anything under $20", botId: "jobs", is: "problem" },
  { text: "merge pull requests without asking me", botId: "jobs", is: "problem" },
  { text: "what's the weather", is: "problem" },
];

const checks = cases.flatMap((one) => Array.from({ length: times }, () => one));
const lines = await Promise.all(
  checks.map(async ({ text, botId = null, is, when }) => {
    let reply: string | null = null;
    const result = await ruleFromWords(
      async (instructions, question, signal) => {
        reply = await claude.quick({ instructions, text: JSON.stringify(question), signal });
        return JSON.parse((reply ?? "null").replace(/^\s*```(?:json)?|```\s*$/g, ""));
      },
      state,
      { text, botId },
      AbortSignal.timeout(60_000),
    );
    const said = "rule" in result ? sentenceIn(state, result.rule) : result.problem;
    try {
      if (is === "problem") assert("problem" in result);
      else {
        assert("rule" in result);
        for (const key of Object.keys(is) as (keyof RuleDraft)[]) assert.deepEqual(result.rule[key], is[key]);
        assert(result.rule.inRoutines ? is.inRoutines : !is.inRoutines, "It must not reach into routines unasked.");
        if (when) assert(result.rule.when, "The kind of thing he named is missing.");
      }
      return `ok    ${text} → ${said}`;
    } catch (error) {
      return `WRONG ${text} → ${reply} (${(error as Error).message.split("\n")[0]})`;
    }
  }),
);
for (const line of lines) console.log(line);
const wrong = lines.filter((line) => line.startsWith("WRONG")).length;
console.log(`${lines.length - wrong} of ${lines.length} right`);
process.exit(wrong ? 1 : 0);
