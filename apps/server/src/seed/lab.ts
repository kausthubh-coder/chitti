import { forEveryApp } from "@chitti/core/dynamicCard.logic";
import { REMIND_AFTER_MS, wantsReminder } from "@chitti/core/notices.logic";
import type {
  ApprovalCard,
  Bot,
  CardClose,
  ChatItem,
  ChatItemOf,
  EventBody,
  MemoryEntry,
  Routine,
} from "@chitti/core/protocol";
import type { EventLog } from "../events/eventLog.ts";
import type { Ledger } from "../usage/ledger.ts";
import { LAB_PLACES } from "./labMaps.ts";
import { LAB_THREAD_IDS } from "./labThreads.ts";

function labEvents(now: number): { at: number; body: EventBody }[] {
  const ago = (minutes: number) => now - minutes * 60_000;
  const bots: Bot[] = [
    {
      id: "school",
      color: "blue",
      blob: 0,
      job: "Handles Moodle: finds work, uploads it, asks before submitting.",
      task: "Problem Set 4",
      apps: ["drive", "gmail", "moodle"],
      skills: [],
      createdAt: ago(430) - 20 * 86_400_000,
    },
    {
      id: "infra",
      color: "teal",
      blob: 1,
      job: "Looks after your domains, servers and accounts.",
      task: "kausthubh.dev",
      apps: ["cf", "github"],
      skills: [],
      createdAt: ago(430) - 18 * 86_400_000,
    },
    {
      id: "inbox",
      color: "orange",
      blob: 2,
      job: "Keeps Gmail tidy every morning.",
      task: "Morning cleanup",
      apps: ["gmail/personal", "gmail/work", "cal"],
      defaultAccounts: { gmail: "personal" },
      skills: [],
      createdAt: ago(430) - 15 * 86_400_000,
    },
    {
      id: "research",
      color: "purple",
      blob: 1,
      job: "Finds and compares things to buy.",
      task: "Laptop stand",
      apps: ["notion", "chrome", "mcp.notes"],
      skills: [],
      createdAt: ago(430) - 9 * 86_400_000,
    },
    {
      id: "errands",
      color: "green",
      blob: 0,
      job: "Books appointments and small chores.",
      task: "Dentist",
      apps: ["cal", "chrome", "phone.notifications", "mcp.weather"],
      skills: [],
      createdAt: ago(430) - 6 * 86_400_000,
    },
    {
      id: "cto",
      color: "pink",
      blob: 2,
      job: "Runs coding threads in T3 Code and asks before merging.",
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
  const approval = (botId: string, at: number, card: ApprovalCard): ChatItemOf<"card"> => ({
    kind: "card",
    id: id(),
    botId,
    at,
    card,
    answer: null,
    waiter: { kind: "message" },
  });
  const email = (at: number, name: string, to: string, subject: string, body: string) =>
    approval("inbox", at, {
      type: "approval",
      action: "send",
      title: `Send your reply to ${name}?`,
      rows: [],
      about: {
        kind: "email",
        email: { from: "kaust@school.edu", to: [to], cc: [], subject, body },
        editable: ["to", "cc", "subject", "body"],
      },
      confirm: "Send",
      decline: "Not now",
    });

  const kriyanStarted = steps("cto", ago(259), "Started a coding thread in kriyan");
  const chittiStarted = steps("cto", ago(11), "Started a coding thread in chitti");
  const onIt = bot(
    "cto",
    ago(11),
    "On it: a thread in chitti is fixing the flaky login test. I'll tell you when its PR is up.",
  );
  const { kriyanThread, chittiThread } = LAB_THREAD_IDS;
  const tracked: Record<string, { at: number; body: EventBody }[]> = {
    [kriyanStarted.id]: [
      {
        at: ago(259),
        body: {
          type: "t3.thread",
          thread: {
            id: kriyanThread,
            botId: "cto",
            title: "Dark mode toggle in settings",
            project: "kriyan",
            status: "completed",
            waiting: false,
            pr: { url: "https://github.com/kausthubh-coder/kriyan/pull/42", number: 42, state: "open" },
            updatedAt: new Date(ago(70)).toISOString(),
            line: "PR #42 is up: 5 files, and the new settings test passes.",
            lineAt: ago(70),
            model: "gpt-6.3-astra",
            effort: "high",
            mode: "auto",
            changes: { files: 5, additions: 186, deletions: 23 },
            checks: { passed: 2, failed: 0, pending: 1 },
            worktree: "dark-mode-toggle",
            link: `https://app.t3.codes/threads/seed/${encodeURIComponent(kriyanThread)}`,
          },
        },
      },
    ],
    [chittiStarted.id]: [
      {
        at: ago(11),
        body: {
          type: "t3.thread",
          thread: {
            id: chittiThread,
            botId: "cto",
            title: "Fix the flaky login test",
            project: "chitti",
            status: "running",
            waiting: false,
            pr: null,
            updatedAt: new Date(ago(1)).toISOString(),
            line: "Running the login test 20 times in a row: 14 of 20 pass so far.",
            lineAt: ago(1),
            model: "claude-opus-5-5",
            effort: "high",
            mode: "auto",
            progress: { done: 2, total: 4 },
            worktree: "flaky-login",
            link: `https://app.t3.codes/threads/seed/${encodeURIComponent(chittiThread)}`,
          },
        },
      },
    ],
    [onIt.id]: [
      {
        at: ago(3),
        body: {
          type: "handoff.asked",
          handoff: {
            id: "seed-thread-ask",
            from: `t3:${chittiThread}`,
            to: "cto",
            task: "Read the Vercel preview build logs for the login page. The test fails only on preview.",
            thread: { title: "Fix the flaky login test", project: "chitti" },
          },
        },
      },
    ],
  };

  const duoCard = id();
  const payCard = id();
  const appointment = bot("errands", ago(1688), "Booked Tue Oct 28 at 4:30 with Dr. Patel. It's on your calendar.");
  const items: ChatItem[] = [
    user("school", ago(18), "Submit problem set 4 for Econ 201 on Moodle when it's ready. The PDF is in Drive."),
    steps("school", ago(17), "Searched Drive", "Read PS4_final.pdf"),
    bot("school", ago(16), "Found it. All 5 questions are answered, so I'm signing in to Moodle."),
    {
      kind: "steps",
      id: id(),
      botId: "school",
      at: ago(8),
      by: "worker",
      open: true,
      steps: [
        { kind: "browse", title: "Used Chrome", host: "moodle.school.edu", at: ago(8) },
        { kind: "tool", title: "Signed in with your school login", at: ago(7) },
        { kind: "you", title: "Asked you for a Duo check", at: ago(6) },
      ],
    },
    {
      kind: "card",
      id: duoCard,
      botId: "school",
      at: ago(6),
      card: { type: "blocked", reason: "Moodle wants a Duo check.", screen: "tab", target: "moodle.school.edu" },
      answer: null,
    },
    steps("infra", ago(746), "Checked Cloudflare Registrar"),
    bot("infra", ago(740), "It expires Thursday. A year costs $12.20 on the Visa in 1Password."),
    {
      kind: "card",
      id: payCard,
      botId: "infra",
      at: ago(739),
      card: {
        type: "approval",
        action: "pay",
        origin: { type: "routine", routineId: "seed-renewals", title: "Renewals" },
        title: "Pay $12.20 to renew kausthubh.dev?",
        site: "https://dash.cloudflare.com",
        payment: { amount: "$12.20", card: "Visa ending 4242" },
        rows: [["For", "kausthubh.dev, 1 year"]],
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
          editable: ["to", "cc", "subject", "body"],
        },
        confirm: "Send",
        decline: "Not now",
      },
      answer: null,
    },
    email(
      ago(521),
      "Jordan",
      "Jordan Lee <jordan@example.edu>",
      "Re: Lab check-in",
      "Hey Jordan, I can meet at 2 on Wednesday. I'll bring the latest results.",
    ),
    email(
      ago(520),
      "Priya",
      "Priya Shah <priya@example.edu>",
      "Re: Slides for Friday",
      "Thanks, Priya. I'll take the first two slides and hand it over to you for the demo.",
    ),
    email(
      ago(519),
      "Sam",
      "Sam Rivera <sam@example.edu>",
      "Re: Office hours",
      "Hi Sam, Tuesday at 11 works for me. I have one question about the practice problems.",
    ),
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
    {
      kind: "steps",
      id: id(),
      botId: "research",
      at: ago(90),
      by: "worker",
      open: true,
      steps: [
        { kind: "search", title: "Searched Amazon and RTINGS", at: ago(90) },
        { kind: "browse", title: "Used Chrome", host: "amazon.com", at: ago(2) },
      ],
    },
    {
      kind: "card",
      id: id(),
      botId: "research",
      at: ago(85),
      card: { type: "watch", note: "Reading reviews for the Nulaxy C1 now.", screen: "tab", target: "amazon.com" },
      answer: null,
    },
    user("cto", ago(260), "Add a dark mode toggle to kriyan's settings. Open a PR and I'll look."),
    kriyanStarted,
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
    chittiStarted,
    onIt,
    {
      kind: "card",
      id: id(),
      botId: "cto",
      at: ago(2),
      card: {
        type: "login-permission",
        host: "vercel.com",
        site: "Vercel",
        owner: null,
        reason: "Read the preview build logs the login thread asked for",
      },
      answer: null,
      waiter: { kind: "message" },
      fromThread: { id: chittiThread, title: "Fix the flaky login test" },
    },
    user("errands", ago(1710), "Book a dentist cleaning next week, afternoons."),
    solSteps("errands", ago(1695), "Signed in to Zocdoc with Chitti's passkey", "Added it to Calendar"),
    appointment,
    user("errands", ago(64), "Thai near campus for 4 tonight?"),
    bot("errands", ago(63), "Three are open. The first is the closest."),
    {
      kind: "card",
      id: id(),
      botId: "errands",
      at: ago(63),
      card: forEveryApp({
        type: "dynamic",
        title: "Thai near campus",
        blocks: [{ type: "places", places: LAB_PLACES.map((place) => place.id), near: "campus", travel: "walk" }],
        submit: "Send",
        dismiss: "Not now",
      }),
      answer: null,
    },
    user("errands", ago(52), "Remind me about the dry cleaning. My to-dos are in Todoist."),
    {
      kind: "card",
      id: id(),
      botId: "errands",
      at: ago(51),
      card: {
        type: "connect",
        why: "To add the dry cleaning to your list",
        target: { kind: "app", app: "todoist", name: "Todoist", about: "Read, add and finish tasks" },
      },
      answer: null,
    },
  ];

  const days = (d: number) => now - d * 86_400_000;
  const answered = (
    item: ChatItemOf<"card">,
    at: number,
    answer: "approve" | "decline",
    via: CardClose["via"],
    commandId: string,
    together?: number,
  ): { at: number; body: EventBody }[] => [
    { at: item.at, body: { type: "item.added", item } },
    {
      at,
      body: {
        type: "card.closed",
        botId: item.botId,
        itemId: item.id,
        close: {
          status: "answered",
          why: "answer",
          by: "you",
          via,
          answer: { type: answer },
          ...(together === undefined ? {} : { together }),
          commandId,
        },
      },
    },
  ];
  const history = [
    ...answered(
      approval("errands", days(3) - 600_000, {
        type: "approval",
        action: "other",
        origin: { type: "signal", kind: "gmail", signalId: "seed-dentist-mail" },
        title: "Add your dentist cleaning to Calendar?",
        rows: [
          ["Calendar", "Personal"],
          ["When", "Tue Oct 28 at 4:30 PM"],
        ],
        confirm: "Add to Calendar",
        decline: "Not now",
      }),
      days(3),
      "approve",
      "web",
      "seed-calendar",
    ),
    ...answered(
      email(
        days(2) - 600_000,
        "Alex",
        "Alex Kim <alex@example.edu>",
        "Re: Volunteer shift",
        "Hi Alex, I can cover the noon shift.",
      ),
      days(2),
      "decline",
      "notification",
      "seed-volunteer",
    ),
    ...answered(
      email(
        days(1) - 600_000,
        "Nina",
        "Nina Patel <nina@example.edu>",
        "Re: Library room",
        "Thanks, Nina. Room 204 works for me.",
      ),
      days(1),
      "approve",
      "android",
      "seed-allow-all",
      2,
    ),
    ...answered(
      email(
        days(1) - 600_000,
        "Eli",
        "Eli Brooks <eli@example.edu>",
        "Re: Project outline",
        "Hey Eli, I'm good with the outline. I'll draft the intro.",
      ),
      days(1),
      "approve",
      "android",
      "seed-allow-all",
      2,
    ),
  ].sort((a, b) => a.at - b.at);
  const fact = (scope: string, text: string, source: MemoryEntry["source"], at: number, from?: string): EventBody => ({
    type: "memory.learned",
    scope,
    entry: { id: id(), text, source, at, ...(from ? { from } : {}) },
  });
  const facts: EventBody[] = [
    fact("team", "He goes by Kausthubh and lives on Eastern time.", "he said", days(22)),
    fact("team", "Purchases use the Visa ending 4242.", "he said", days(21)),
    fact("team", "He reads on his phone between classes, so keep replies short.", "he said", days(14)),
    fact("school", "Courses: Econ 201, CS 220, Writing 150.", "document", days(4), "Moodle"),
    fact("school", "He wants to OK every submission, even when it's finished early.", "he said", days(21)),
    fact("school", "Problem Set 4 is due Mon Oct 27, 11:59 PM.", "document", days(0), "Moodle"),
    fact("inbox", "Never unsubscribe from school or bank senders.", "he said", days(12)),
    fact("inbox", "Keep Lenny's Newsletter.", "he said", days(0)),
    fact("infra", "Domains renew through Cloudflare Registrar.", "document", days(6), "Cloudflare"),
    fact("research", "Stay under $40 unless he says otherwise.", "he said", days(0)),
    fact("errands", "His dentist is Dr. Patel at BrightSmile, afternoons only.", "he said", days(0)),
    fact("errands", "The dentist is booked for Tue Oct 28 at 4:30 with Dr. Patel.", "my work", appointment.at),
  ];
  const routine = (
    botId: string,
    title: string,
    prompt: string,
    schedule: Routine["schedule"],
    routineId = id(),
  ): EventBody => ({
    type: "routine.added",
    routine: { id: routineId, botId, title, prompt, schedule, enabled: true, createdAt: now, lastRunAt: null },
  });
  const everyDay = [0, 1, 2, 3, 4, 5, 6];
  const moodleCheck = routine(
    "school",
    "Check Moodle for new work",
    "Look for new assignments and due dates on Moodle.",
    {
      kind: "weekly",
      time: "16:00",
      days: [1, 2, 3, 4, 5],
    },
  );
  const moodleRoutine = moodleCheck.type === "routine.added" ? moodleCheck.routine.id : "";
  const routines: EventBody[] = [
    moodleCheck,
    routine(
      "inbox",
      "Morning cleanup",
      "Archive newsletters and promos; ask before unsubscribing.",
      { kind: "weekly", time: "07:00", days: everyDay },
      "seed-cleanup",
    ),
    routine(
      "infra",
      "Renewals",
      "Check domains and subscriptions that renew this month.",
      { kind: "monthly", time: "09:00", day: 1 },
      "seed-renewals",
    ),
    routine("school", "WebAssign mail", "Check what changed on WebAssign and tell him if a due date moved.", {
      kind: "gmail",
      account: "school",
      from: "*@ncsu.edu",
      words: ["WebAssign"],
    }),
    routine("errands", "Rides", "If a ride is arriving, tell him the car and how long; skip receipts and promos.", {
      kind: "phone.notification",
      app: "Uber",
      words: [],
    }),
  ];

  const live: EventBody[] = [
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
        ["school", "drive", "drive.files.get", "allowed", 9, "Lab 7 handout"],
        ["research", "notion", "notion.pages.create", "allowed", 26, "Laptop stands"],
        ["inbox", "gmail", "gmail.users.messages.modify", "allowed", 488, "14 emails", "seed-cleanup"],
        ["inbox", "gmail", "gmail.users.messages.send", "declined", 2400],
      ] as const
    ).map(
      ([botId, app, tool, outcome, minutes, subject, routineId]): EventBody => ({
        type: "tool.used",
        use: {
          id: id(),
          botId,
          app,
          tool,
          subject,
          outcome,
          ...(routineId ? { origin: { type: "routine", routineId } } : {}),
          at: ago(minutes),
        },
      }),
    ),
  ];
  const running: { at: number; body: EventBody }[] = [
    {
      at: ago(400),
      body: {
        type: "routine.run.started",
        id: "seed-run-moodle",
        routineId: moodleRoutine,
        botId: "school",
        title: "Check Moodle for new work",
        causes: [],
      },
    },
    {
      at: ago(399),
      body: {
        type: "routine.run.ended",
        id: "seed-run-moodle",
        botId: "school",
        status: "failed",
        reason: "Moodle's sign-in page didn't load.",
      },
    },
    { at: ago(679), body: { type: "card.reminded", botId: "infra", itemId: payCard, remindedAt: ago(679) } },
    {
      at: ago(200),
      body: {
        type: "account.health",
        app: "gmail",
        account: "school",
        record: { health: "signin", problem: "Google signed Chitti out.", at: ago(200) },
      },
    },
    ...(["personal", "work"] as const).flatMap((account) => [
      {
        at: ago(200),
        body: {
          type: "account.health" as const,
          app: "gmail",
          account,
          record: { health: "working" as const, problem: null, at: ago(200) },
        },
      },
    ]),
    ...(["personal", "work", "school"] as const).map((account) => ({
      at: ago(200),
      body: {
        type: "account.named" as const,
        app: "gmail",
        account,
        label: `${account[0]!.toUpperCase()}${account.slice(1)}`,
      },
    })),
    { at: ago(96), body: { type: "turn.started", botId: "research", turnId: "seed-turn", harness: "codex" } },
    {
      at: ago(95),
      body: {
        type: "work.started",
        botId: "research",
        workId: "seed-work-research",
        task: 'Find a laptop stand under $40 that fits a 14" MacBook',
        label: "Laptop stands",
      },
    },
    { at: ago(18), body: { type: "turn.started", botId: "school", turnId: "seed-turn-school", harness: "codex" } },
    {
      at: ago(14),
      body: {
        type: "work.started",
        botId: "school",
        workId: "seed-work-school",
        task: "Submit Econ 201 problem set 4 on Moodle",
        label: "Problem set 4",
      },
    },
    { at: ago(6), body: { type: "lease.changed", resource: "browser:school", holder: "school", epoch: 1 } },
    {
      at: ago(240),
      body: {
        type: "rule.saved",
        rule: {
          id: "4b0e6c1a-2f8d-4e3b-9a51-7c6d2e1f0a93",
          says: "does",
          botId: "school",
          kinds: ["submit"],
          where: { type: "domain", domain: "moodle.school.edu" },
          savedAt: ago(240),
        },
      },
    },
  ];
  return [
    ...bots.map((bot) => ({ at: now, body: { type: "bot.created" as const, bot } })),
    ...history,
    ...live.flatMap((body) => [
      { at: now, body },
      ...(body.type === "item.added" ? (tracked[body.item.id] ?? []) : []),
    ]),
    ...running,
  ];
}

export function seedLab(log: EventLog) {
  const now = Date.now();
  log.importHistory(labEvents(now));
  log.importHistory(
    Object.values(log.state().cards).flatMap((card) => {
      const remindedAt = (card.postedAt ?? now) + REMIND_AFTER_MS;
      if (!wantsReminder(card) || remindedAt > now) return [];
      return [
        { at: remindedAt, body: { type: "card.reminded" as const, botId: card.botId, itemId: card.id, remindedAt } },
      ];
    }),
  );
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
    ledger.record("codex", {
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
