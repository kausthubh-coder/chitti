import type { ThreadDetail } from "@chitti/core/protocol";

export const LAB_THREAD_IDS = {
  kriyanThread: "mcp:launch:seed-kriyan-dark-mode",
  chittiThread: "mcp:launch:seed-chitti-flaky-login",
};

const effort = (...ids: string[]) => ids.map((id) => ({ id, label: `${id[0]!.toUpperCase()}${id.slice(1)}` }));
const CLAUDE_MODELS = [
  { id: "claude-opus-5-5", label: "Opus 5.5", efforts: effort("low", "medium", "high", "max") },
  { id: "claude-sonnet-5-5", label: "Sonnet 5.5", efforts: effort("low", "medium", "high") },
];
const GPT_MODELS = [{ id: "gpt-6.3-astra", label: "GPT-6.3-Astra", efforts: effort("low", "medium", "high", "max") }];

export function labThreads(now = Date.now()): Record<string, ThreadDetail> {
  const ago = (minutes: number) => now - minutes * 60_000;
  return {
    [LAB_THREAD_IDS.kriyanThread]: {
      items: [
        {
          kind: "message",
          id: "k1",
          at: ago(259),
          who: "bot",
          text: "Add a dark mode toggle to Settings in kriyan. Done when the choice survives a reload and the settings test covers it. Open a PR and stop; never merge or deploy.",
        },
        {
          kind: "steps",
          id: "k2",
          at: ago(258),
          endedAt: ago(255),
          steps: [
            { kind: "tool", title: "Read SettingsPage.tsx" },
            { kind: "search", title: "Searched for data-theme" },
            { kind: "tool", title: "Read theme.css" },
          ],
        },
        {
          kind: "answered",
          id: "k3",
          at: ago(250),
          asked: "Should the toggle follow the system theme until he picks one?",
          answer: "Yes, follow the system",
        },
        {
          kind: "steps",
          id: "k4",
          at: ago(249),
          endedAt: ago(238),
          steps: [
            { kind: "edit", title: "Created themeStore.ts" },
            { kind: "edit", title: "Edited SettingsPage.tsx" },
            { kind: "edit", title: "Edited theme.css" },
            { kind: "command", title: "Run the settings test", failed: true },
            { kind: "edit", title: "Edited themeStore.ts" },
            { kind: "command", title: "Run the settings test" },
          ],
        },
        {
          kind: "message",
          id: "k5",
          at: ago(120),
          who: "you",
          text: "Use the same segmented control as the other settings.",
        },
        {
          kind: "steps",
          id: "k6",
          at: ago(119),
          endedAt: ago(71),
          steps: [
            { kind: "edit", title: "Edited SettingsPage.tsx" },
            { kind: "command", title: "Run all checks" },
          ],
        },
        {
          kind: "message",
          id: "k7",
          at: ago(70),
          who: "agent",
          text: "PR #42 is up: 5 files, and the new settings test passes.\n\n- The toggle uses the shared segmented control with **System**, **Light** and **Dark**.\n- The choice is saved in `localStorage` and applied before the first paint, so there's no flash.",
        },
      ],
      earlier: false,
      ask: null,
      todo: [],
      files: [
        { path: "src/features/settings/SettingsPage.tsx", change: "changed", additions: 62, deletions: 11 },
        { path: "src/lib/themeStore.ts", change: "added", additions: 41, deletions: 0 },
        { path: "src/lib/themeStore.test.ts", change: "added", additions: 55, deletions: 0 },
        { path: "src/ui/theme.css", change: "changed", additions: 22, deletions: 10 },
        { path: "index.html", change: "changed", additions: 6, deletions: 2 },
      ],
      models: GPT_MODELS,
    },
    [LAB_THREAD_IDS.chittiThread]: {
      items: [
        {
          kind: "message",
          id: "c1",
          at: ago(11),
          who: "bot",
          text: "Fix the flaky login test in chitti. Find the real cause first. Done when the test passes 20 times in a row. Open a PR and stop.",
        },
        {
          kind: "steps",
          id: "c2",
          at: ago(10),
          endedAt: ago(6),
          steps: [
            { kind: "tool", title: "Read login.test.ts" },
            { kind: "command", title: "Run the login test 20 times", failed: true },
            { kind: "search", title: "Searched for setTimeout" },
          ],
        },
        {
          kind: "message",
          id: "c3",
          at: ago(5),
          who: "agent",
          text: "The test reads the session before the server has saved it. It fails about 1 time in 4. I'm making the login route wait for the write.",
        },
        {
          kind: "steps",
          id: "c4",
          at: ago(4),
          endedAt: ago(1),
          steps: [
            { kind: "edit", title: "Edited loginRoute.ts" },
            { kind: "command", title: "Run the login test 20 times" },
          ],
        },
      ],
      earlier: false,
      ask: null,
      todo: [
        { text: "Reproduce the failure", status: "completed" },
        { text: "Find the cause", status: "completed" },
        { text: "Run the login test 20 times", status: "running" },
        { text: "Open the PR", status: "pending" },
      ],
      files: [],
      models: CLAUDE_MODELS,
    },
  };
}
