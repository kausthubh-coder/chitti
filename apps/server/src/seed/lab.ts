import type { Bot, ChatItem, ChatItemOf, EventBody, Routine } from "@chitti/core/protocol";
import type { EventLog } from "../events/eventLog.ts";
import type { Ledger } from "../usage/ledger.ts";

export function labEvents(now = Date.now()): EventBody[] {
  const ago = (minutes: number) => now - minutes * 60_000;
  const bots: Bot[] = [
    {
      id: "school",
      color: "blue",
      blob: 0,
      about: "Handles Moodle: finds work, uploads it, asks before submitting.",
      task: "Problem Set 4",
      apps: ["drive", "gmail", "moodle"],
      skills: [],
      createdAt: ago(430) - 20 * 86_400_000,
    },
    {
      id: "infra",
      color: "teal",
      blob: 1,
      about: "Looks after your domains, servers and accounts.",
      task: "kausthubh.dev",
      apps: ["cf", "github"],
      skills: [],
      createdAt: ago(430) - 18 * 86_400_000,
    },
    {
      id: "inbox",
      color: "orange",
      blob: 2,
      about: "Keeps Gmail tidy every morning.",
      task: "Morning cleanup",
      apps: ["gmail", "cal"],
      skills: [],
      createdAt: ago(430) - 15 * 86_400_000,
    },
    {
      id: "research",
      color: "purple",
      blob: 1,
      about: "Finds and compares things to buy.",
      task: "Laptop stand",
      apps: ["notion", "chrome"],
      skills: [],
      createdAt: ago(430) - 9 * 86_400_000,
    },
    {
      id: "errands",
      color: "green",
      blob: 0,
      about: "Books appointments and small chores.",
      task: "Dentist",
      apps: ["cal", "chrome"],
      skills: [],
      createdAt: ago(430) - 6 * 86_400_000,
    },
    {
      id: "cto",
      color: "pink",
      blob: 2,
      about: "Runs coding threads in T3 Code and asks before merging.",
      task: "Dark mode",
      apps: ["github", "plugin.t3"],
      skills: [],
      createdAt: ago(430) - 3 * 86_400_000,
    },
  ];
  let n = 0;
  const id = () => `seed-${++n}`;
  const user = (botId: string, t: number, text: string): ChatItem => ({ kind: "user", id: id(), botId, at: t, text });
  const bot = (botId: string, t: number, text: string, harness: "codex" | "claude" = "claude"): ChatItem => ({
    kind: "bot",
    id: id(),
    botId,
    at: t,
    text,
    harness,
  });
  const steps = (botId: string, t: number, ...titles: string[]): ChatItemOf<"steps"> => ({
    kind: "steps",
    id: id(),
    botId,
    at: t,
    steps: titles.map((title) => ({ kind: "tool", title })),
    open: false,
  });
  const solSteps = (botId: string, t: number, ...titles: string[]): ChatItem => ({
    ...steps(botId, t, ...titles),
    by: "worker",
  });

  const items: ChatItem[] = [
    user("school", ago(18), "Submit problem set 4 for Econ 201 on Moodle when it's ready. The PDF is in Drive."),
    steps("school", ago(17), "Searched Drive", "Read PS4_final.pdf"),
    bot("school", ago(16), "Found it. All 5 questions are answered, so I'm signing in to Moodle."),
    solSteps("school", ago(8), "Opened Moodle in Chrome", "1Password filled your school login"),
    {
      kind: "card",
      id: id(),
      botId: "school",
      at: ago(6),
      card: { type: "blocked", reason: "Moodle wants a Duo check.", screen: "tab", target: "moodle.school.edu" },
      answer: null,
    },
    user("infra", ago(750), "Renew kausthubh.dev before it lapses."),
    steps("infra", ago(746), "Checked Cloudflare Registrar"),
    bot("infra", ago(740), "It expires Thursday. A year costs $12.20 on the Visa in 1Password."),
    {
      kind: "card",
      id: id(),
      botId: "infra",
      at: ago(739),
      card: {
        type: "approval",
        action: "pay",
        title: "Pay $12.20 to renew kausthubh.dev?",
        rows: [
          ["For", "kausthubh.dev, 1 year"],
          ["Card", "Visa ending 4242"],
        ],
        confirm: "Pay $12.20",
        decline: "Not now",
      },
      answer: null,
    },
    user("inbox", ago(524), "Tell Maya I can't make Thursday's study group, but Friday after 3 works."),
    steps("inbox", ago(523), "Read the thread with Maya", "Wrote the reply"),
    {
      kind: "card",
      id: id(),
      botId: "inbox",
      at: ago(522),
      card: {
        type: "approval",
        action: "send",
        title: "Send your reply to Maya?",
        rows: [],
        about: {
          kind: "email",
          email: {
            from: "kausthubh2007@gmail.com",
            to: ["Maya Chen <maya.chen@ncsu.edu>"],
            cc: [],
            subject: "Re: CS 220 study group",
            body: "Hey Maya,\n\nI can't make Thursday, sorry. Friday after 3 works for me if that's good for everyone.\n\nKausthubh",
          },
        },
        confirm: "Send",
        decline: "Not now",
      },
      answer: null,
    },
    bot("inbox", ago(490), "Morning! I archived 28 threads.", "claude"),
    bot(
      "inbox",
      ago(489),
      "Three senders mail you every day, and you haven't opened any of them in 60 days.",
      "claude",
    ),
    {
      kind: "card",
      id: id(),
      botId: "inbox",
      at: ago(488),
      card: {
        type: "question",
        prompt: "Unsubscribe from which?",
        options: [
          { key: "A", label: "Medium Daily Digest" },
          { key: "B", label: "LinkedIn Job Alerts" },
          { key: "C", label: "Product Hunt Daily" },
          { key: "D", label: "All three" },
          { key: "E", label: "Keep them all" },
        ],
      },
      answer: null,
    },
    user("research", ago(100), 'Find me a laptop stand under $40 that fits a 14" MacBook.'),
    solSteps("research", ago(90), "Searched Amazon and RTINGS", "Saved 4 picks so far"),
    {
      kind: "card",
      id: id(),
      botId: "research",
      at: ago(85),
      card: { type: "watch", note: "Reading reviews for the Nulaxy C1 now.", screen: "tab", target: "amazon.com" },
      answer: null,
    },
    user("cto", ago(260), "Add a dark mode toggle to kriyan's settings. Open a PR and I'll look."),
    steps("cto", ago(259), "Started a coding thread in kriyan"),
    bot("cto", ago(70), "The PR is up: 5 files, and the new settings test passes. The Android build is still running."),
    {
      kind: "card",
      id: id(),
      botId: "cto",
      at: ago(69),
      card: {
        type: "approval",
        action: "merge",
        title: "Merge PR #42 into main?",
        rows: [],
        about: {
          kind: "pr",
          thread: "Dark mode toggle in settings",
          pr: {
            repo: "kausthubh-coder/kriyan",
            number: 42,
            title: "Add a dark mode toggle to settings",
            url: "https://github.com/kausthubh-coder/kriyan/pull/42",
            head: "dark-mode-toggle",
            base: "main",
            additions: 186,
            deletions: 23,
            files: 5,
            checks: { passed: 2, failed: 0, pending: 1 },
          },
        },
        confirm: "Merge #42",
        decline: "Don't",
      },
      answer: null,
    },
    user("cto", ago(12), "Also the login test in chitti fails about once a week. Get someone on it."),
    {
      kind: "card",
      id: id(),
      botId: "cto",
      at: ago(11),
      card: {
        type: "approval",
        action: "code",
        title: "Start a coding thread in chitti?",
        rows: [],
        preview:
          "Fix the flaky login test in `apps/server/src/logins`.\n\n- It fails about once a week in CI.\n- Done when it passes 50 runs in a row.\n- Use the `verify-chitti` skill. Open a PR and stop; never merge.",
        about: { kind: "code", project: "chitti", thread: null, worktree: "main", branch: "fix-flaky-login" },
        confirm: "Start",
        decline: "Don't",
      },
      answer: null,
    },
    user("errands", ago(1710), "Book a dentist cleaning next week, afternoons."),
    solSteps("errands", ago(1695), "Signed in to Zocdoc with Chitti's passkey", "Added it to Calendar"),
    bot("errands", ago(1688), "Booked Tue Oct 28 at 4:30 with Dr. Patel. It's on your calendar."),
  ];

  const days = (d: number) => now - d * 86_400_000;
  const fact = (scope: string, text: string, source: string, at: number): EventBody => ({
    type: "fact.added",
    fact: { id: id(), scope, text, source, at, pinned: false },
  });
  const facts: EventBody[] = [
    fact("team", "Goes by Kausthubh; Eastern time.", "you said it", days(22)),
    fact("team", "Purchases use the Visa ending 4242, and always ask first.", "you said it", days(21)),
    fact("team", "Prefers brief answers.", "learned from chats", days(14)),
    fact("team", "Likes short replies; reads on his phone between classes.", "learned from chats", days(0)),
    fact("team", "Dentist: Dr. Patel at BrightSmile, afternoons only.", "errands", days(0)),
    fact("school", "Courses: Econ 201, CS 220, Writing 150.", "Moodle", days(4)),
    fact("school", "Submissions need your OK, even when finished early.", "you said it", days(21)),
    fact("school", "Problem Set 4 is due Mon Oct 27, 11:59 PM.", "Moodle", days(0)),
    fact("inbox", "Never unsubscribe from school or bank senders.", "you said it", days(12)),
    fact("inbox", "Keep Lenny's Newsletter.", "your answer", days(0)),
    fact("infra", "Domains renew through Cloudflare Registrar.", "Cloudflare", days(6)),
    fact("research", "Under $40 unless told otherwise.", "you said it", days(0)),
  ];
  const routine = (botId: string, title: string, prompt: string, schedule: Routine["schedule"]): EventBody => ({
    type: "routine.added",
    routine: { id: id(), botId, title, prompt, schedule, enabled: true, createdAt: now, lastRunAt: null },
  });
  const everyDay = [0, 1, 2, 3, 4, 5, 6];
  const routines: EventBody[] = [
    routine("school", "Check Moodle for new work", "Look for new assignments and due dates on Moodle.", {
      kind: "weekly",
      time: "16:00",
      days: [1, 2, 3, 4, 5],
    }),
    routine("inbox", "Morning cleanup", "Archive newsletters and promos; ask before unsubscribing.", {
      kind: "weekly",
      time: "07:00",
      days: everyDay,
    }),
    routine("infra", "Renewals", "Check domains and subscriptions that renew this month.", {
      kind: "monthly",
      time: "09:00",
      day: 1,
    }),
  ];

  return [
    ...bots.map((b): EventBody => ({ type: "bot.created", bot: b })),
    ...items.map((item): EventBody => ({ type: "item.added", item })),
    ...facts,
    ...routines,
    ...(["school", "inbox", "research", "infra"] as const).flatMap((botId, i): EventBody[] => [
      {
        type: "session.started",
        botId,
        harness: botId === "inbox" ? "claude" : "codex",
        session: `seed-session-${botId}`,
        reason: "first",
      },
      {
        type: "session.usage",
        botId,
        harness: botId === "inbox" ? "claude" : "codex",
        usedTokens: [82_000, 126_000, 36_000, 24_000][i]!,
        windowTokens: 200_000,
      },
    ]),
    ...(
      [
        ["infra", "cf", "cloudflare.registrar.renew", "approved", 2],
        ["school", "drive", "drive.files.get", "allowed", 9],
        ["research", "notion", "notion.pages.create", "allowed", 26],
        ["inbox", "gmail", "gmail.users.messages.modify", "allowed", 488],
        ["inbox", "gmail", "gmail.users.messages.send", "declined", 2400],
      ] as const
    ).map(
      ([botId, app, tool, outcome, minutes]): EventBody => ({
        type: "tool.used",
        use: { id: id(), botId, app, tool, outcome, at: ago(minutes) },
      }),
    ),
    { type: "turn.started", botId: "research", turnId: "seed-turn", harness: "codex" },
  ];
}

export function seedLab(log: EventLog) {
  log.append(...labEvents());
}

export function seedUsage(log: EventLog, ledger: Ledger, now = Date.now()) {
  const MIN = 60_000;
  const runs: [string, number, number][] = [
    ["school", 300, 270],
    ["research", 250, 230],
    ["school", 200, 150],
    ["infra", 140, 128],
    ["research", 95, 70],
  ];
  log.importHistory(
    runs.flatMap(([botId, from, to], i) => [
      {
        at: now - from * MIN,
        body: { type: "turn.started", botId, turnId: `seed-usage-${i}`, harness: "codex" } as const,
      },
      {
        at: now - to * MIN,
        body: {
          type: "turn.ended",
          botId,
          turnId: `seed-usage-${i}`,
          status: "completed",
          tokens: 400_000 + i * 90_000,
        } as const,
      },
    ]),
  );
  const resetsAt = labReset(now);
  const points: [number, number][] = [
    [320, 13],
    [300, 14],
    [270, 18],
    [250, 18],
    [230, 21],
    [200, 21],
    [150, 26],
    [140, 26],
    [128, 28],
    [100, 30],
    [80, 32],
    [70, 33],
    [40, 36],
    [10, 38],
  ];
  let seed = 7;
  const days: { at: number; body: EventBody }[] = [];
  for (let d = 83; d >= 1; d--) {
    seed = (seed * 37 + 11) % 101;
    if (seed % 5 === 0) continue;
    days.push({
      at: now - d * 86_400_000,
      body: {
        type: "turn.ended",
        botId: "inbox",
        turnId: `seed-day-${d}`,
        status: "completed",
        tokens: 300_000 + (seed % 70) * 60_000,
      },
    });
  }
  log.importHistory(days);

  log.importHistory([
    { at: now - 100 * MIN, body: { type: "turn.started", botId: "research", turnId: "seed-turn-2", harness: "codex" } },
  ]);
  for (const [minutes, used] of points)
    ledger.record({
      harness: "codex",
      at: now - minutes * MIN,
      blocked: false,
      windows: [{ id: "primary", label: "weekly", usedPercent: used, resetsAt }],
    });
}

const labReset = (now: number) => Math.round((now + 3 * 86_400_000) / 3_600_000) * 3_600_000;

export const LAB_LIMITS = (now = Date.now()) => ({
  codex: {
    harness: "codex" as const,
    at: now,
    blocked: false,
    windows: [{ id: "primary", label: "weekly", usedPercent: 38, resetsAt: labReset(now) }],
  },
  claude: {
    harness: "claude" as const,
    at: now,
    blocked: false,
    windows: [
      { id: "five_hour", label: "5-hour", usedPercent: 12, resetsAt: now + 3.5 * 3_600_000 },
      { id: "seven_day", label: "weekly", usedPercent: 30, resetsAt: now + 4 * 86_400_000 },
    ],
  },
});
