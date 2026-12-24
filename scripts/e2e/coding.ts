import assert from "node:assert/strict";
import type { T3Thread, ThreadDetail, ThreadItem } from "@chitti/core/protocol";
import { checkChat } from "./chat-fixture.ts";

const MINUTE = 60_000;
const start = Date.now();
const ago = (minutes: number) => start - minutes * MINUTE;

const PR = { url: "https://github.com/example/notes/pull/7", number: 7, state: "open" as const };
const DONE = { status: "completed", pr: PR, changes: { files: 3, additions: 61, deletions: 12 } };
const QUESTION = {
  id: "ask-1",
  kind: "question" as const,
  text: "Where should the export button go?",
  question: "place",
  options: ["Toolbar", "Settings"],
};
const APPROVAL = { id: "ask-2", kind: "approval" as const, text: "Run bun add papaparse" };

const LAPTOP = { id: "env-laptop", name: "laptop" };

const states: [string, string, Partial<T3Thread>][] = [
  ["running", "Running", { status: "running", line: "Writing the CSV writer", progress: { done: 1, total: 3 } }],
  ["question", "Question for you", { status: "waiting", waiting: true, ask: QUESTION }],
  ["approval", "Needs your OK", { status: "waiting", waiting: true, ask: APPROVAL }],
  ["plan", "Plan ready", { status: "completed", planReady: true, line: undefined }],
  ["changes", "Changes ready", { ...DONE, pr: null, line: "The export works. I haven't opened a PR yet." }],
  ["failing", "Checks failed", { ...DONE, checks: { passed: 2, failed: 1, pending: 0 }, line: "PR #7 is up." }],
  ["ready", "Ready to merge", { ...DONE, checks: { passed: 3, failed: 0, pending: 0 }, line: "PR #7 is up." }],
  ["merged", "Merged", { ...DONE, pr: { ...PR, state: "merged" }, line: "PR #7 is up." }],
  ["laptop", "Running", { status: "running", machine: LAPTOP, his: true, away: true, line: "Reading your prompts" }],
  ["failed", "Failed", { status: "failed", error: "The model's usage limit was reached." }],
];

const opening: ThreadItem[] = [
  { kind: "message", id: "m1", at: ago(9), who: "bot", text: "Add a CSV export to notes. Open a PR and stop." },
  {
    kind: "steps",
    id: "m2",
    at: ago(8),
    endedAt: ago(6),
    steps: [
      { kind: "tool", title: "Read NotesPage.tsx" },
      { kind: "command", title: "Run the tests", failed: true },
    ],
  },
  {
    kind: "message",
    id: "m2b",
    at: ago(6),
    who: "agent",
    text: "One test already fails on `main`. I'll fix it first.",
  },
];
const sample = (part: Partial<ThreadDetail>): ThreadDetail => ({
  items: opening,
  earlier: false,
  ask: null,
  todo: [],
  files: [],
  models: [
    { id: "claude-opus-5-5", label: "Opus 5.5", efforts: [{ id: "high", label: "High" }] },
    { id: "claude-sonnet-5-5", label: "Sonnet 5.5", efforts: [{ id: "high", label: "High" }] },
  ],
  ...part,
});

const sampleThreads: Record<string, ThreadDetail> = {
  running: sample({
    todo: [
      { text: "Read the notes page", status: "completed" },
      { text: "Write the CSV writer", status: "running" },
      { text: "Open a PR", status: "pending" },
    ],
  }),
  question: sample({
    ask: {
      id: "ask-1",
      kind: "question",
      text: QUESTION.text,
      questions: [
        {
          id: "place",
          question: QUESTION.text,
          many: false,
          options: [
            { label: "Toolbar", detail: "Always visible" },
            { label: "Settings", detail: "One more tap" },
          ],
        },
      ],
    },
  }),
  plan: sample({
    items: [
      ...opening,
      {
        kind: "plan",
        id: "m3",
        at: ago(5),
        text: "1. Add `toCsv` with tests for commas and quotes.\n2. Add an **Export** button to the toolbar.\n3. Open a PR.",
      },
    ],
  }),
};

await checkChat(
  "coding",
  async ({ page, chitti, base, shot, touch }) => {
    const { log } = chitti;
    const width = touch ? 390 : 1440;
    const height = touch ? 844 : 900;
    log.append({ type: "plugin.set", plugin: "t3", on: true });
    assert(chitti.dispatch("coder", { type: "bot.create", id: "coder", job: "Runs coding work", apps: [] }).ok);
    assert(!log.state().bots.coder?.bot.apps.includes("plugin.t3"));
    for (const [id, , part] of states)
      log.append({
        type: "t3.thread",
        thread: {
          id,
          botId: "coder",
          title: "Export notes as CSV",
          project: "notes",
          status: "running",
          waiting: false,
          pr: null,
          updatedAt: new Date(ago(2)).toISOString(),
          lineAt: ago(2),
          model: "claude-opus-5-5",
          effort: "high",
          mode: "auto",
          worktree: "csv-export",
          ...part,
        },
      });

    log.append({
      type: "item.added",
      item: {
        kind: "user",
        id: "pasted",
        botId: "coder",
        at: Date.now(),
        text: "Is [Thread: Export notes as CSV; ref=thread_laptop] stuck? Compare it with [Thread: Prompting vocabulary gaps; ref=thread_elsewhere] and https://app.t3.codes/threads/env-laptop/other-thread.",
      },
    });

    await page.goto(`${base}/b/coder`);
    for (const [, status] of states)
      await page
        .getByRole("article", { name: `Coding thread Export notes as CSV: ${status}`, exact: true })
        .first()
        .waitFor();
    await page.getByText("Coding in notes on the laptop").waitFor();
    await page.getByText("T3 Code on the laptop isn't answering", { exact: false }).waitFor();
    assert.equal(await page.getByText("ref=thread_", { exact: false }).count(), 0);
    assert.equal(await page.locator(".t3card").count(), states.length);
    await page.setViewportSize({ width, height: 2700 });
    await page.waitForTimeout(1000);
    await shot("cards");
    const covered = await page.locator(".t3card").evaluateAll(
      (cards) =>
        cards.filter((card) => {
          const buttons = card.querySelector(":scope > .cbtns, :scope > .cops");
          const above = buttons?.previousElementSibling;
          return above && buttons.getBoundingClientRect().top < above.getBoundingClientRect().bottom - 1;
        }).length,
    );
    assert.equal(covered, 0, "Buttons cover a thread card's text");
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(1000);
    await shot("chat");

    for (const id of ["running", "question", "plan"]) {
      await page.goto(`${base}/b/coder/thread/${id}`);
      await page.getByRole("region", { name: "Coding thread Export notes as CSV" }).waitFor();
      await page.getByText("2 steps in 2m · 1 failed").waitFor();
      await shot(`view-${id}`);
    }
    const view = page.getByRole("region", { name: "Coding thread Export notes as CSV" });
    await view.getByRole("button", { name: "2 steps in 2m · 1 failed" }).click();
    await view.getByText("Read NotesPage.tsx").waitFor();
    await view.getByRole("button", { name: "Start building" }).waitFor();
    await view.getByRole("textbox").fill("Skip the settings page");
    await page.keyboard.press("Enter");
    await view.getByRole("alert").waitFor();
    assert.equal(await view.getByRole("textbox").inputValue(), "Skip the settings page");
    await page.keyboard.press("Escape");
    await page.waitForURL(`${base}/b/coder`);

    await page.getByRole("button", { name: /: details$/ }).click();
    const pane = page.getByRole("complementary", { name: /details$/ });
    await pane.getByRole("button", { name: /^Can use/ }).click();
    await pane.getByRole("button", { name: "Give it something else" }).click();
    const give = page.getByRole("dialog");
    await give.getByRole("button", { name: "Add T3 Code", exact: true }).click();
    await give.getByText("Added").waitFor();
    await give.getByRole("button", { name: "Close", exact: true }).click();
    await pane.getByRole("button", { name: /^T3 Code/ }).click();
    const start = pane.getByRole("combobox", { name: "Start a coding thread" });
    await start.waitFor();
    assert.equal(await start.inputValue(), "asks");
    const saved = log.state().bots.coder!.bot;
    assert(saved.apps.includes("plugin.t3"));
    await shot("settings");
    await pane.getByRole("combobox", { name: "What a thread may do" }).selectOption("approval-required");
    await page.waitForTimeout(200);
    assert.deepEqual(log.state().bots.coder!.bot.coding, {
      projects: null,
      mode: "approval-required",
      unasked: false,
    });
  },
  { empty: true, sampleThreads },
);
