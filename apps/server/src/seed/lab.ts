import type { Bot, ChatItem, EventBody, Routine } from "@chitti/core/protocol";
import type { EventLog } from "../events/eventLog.ts";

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
      prefers: "codex",
      createdAt: ago(430) - 20 * 86_400_000,
    },
    {
      id: "infra",
      color: "teal",
      blob: 1,
      about: "Looks after your domains, servers and accounts.",
      task: "kausthubh.dev",
      apps: ["cf", "github"],
      prefers: "codex",
      createdAt: ago(430) - 18 * 86_400_000,
    },
    {
      id: "inbox",
      color: "orange",
      blob: 2,
      about: "Keeps Gmail tidy every morning.",
      task: "Morning cleanup",
      apps: ["gmail", "cal"],
      prefers: "claude",
      createdAt: ago(430) - 15 * 86_400_000,
    },
    {
      id: "research",
      color: "purple",
      blob: 1,
      about: "Finds and compares things to buy.",
      task: "Laptop stand",
      apps: ["notion", "chrome"],
      prefers: "codex",
      createdAt: ago(430) - 9 * 86_400_000,
    },
    {
      id: "errands",
      color: "green",
      blob: 0,
      about: "Books appointments and small chores.",
      task: "Dentist",
      apps: ["cal", "chrome"],
      prefers: "codex",
      createdAt: ago(430) - 6 * 86_400_000,
    },
  ];
  let n = 0;
  const id = () => `seed-${++n}`;
  const user = (botId: string, t: number, text: string): ChatItem => ({ kind: "user", id: id(), botId, at: t, text });
  const bot = (botId: string, t: number, text: string, harness: "codex" | "claude" = "codex"): ChatItem => ({
    kind: "bot",
    id: id(),
    botId,
    at: t,
    text,
    harness,
  });
  const steps = (botId: string, t: number, ...titles: string[]): ChatItem => ({
    kind: "steps",
    id: id(),
    botId,
    at: t,
    steps: titles.map((title) => ({ kind: "tool", title })),
    open: false,
  });

  const items: ChatItem[] = [
    user("school", ago(18), "Submit problem set 4 for Econ 201 on Moodle when it's ready. The PDF is in Drive."),
    steps("school", ago(17), "Searched Drive", "Read PS4_final.pdf"),
    bot("school", ago(16), "Found it. All 5 questions are answered, so I'm signing in to Moodle."),
    steps("school", ago(8), "Opened Moodle in Chrome", "1Password filled your school login"),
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
    steps("research", ago(90), "Searched Amazon and RTINGS", "Saved 4 picks so far"),
    {
      kind: "card",
      id: id(),
      botId: "research",
      at: ago(85),
      card: { type: "watch", note: "Reading reviews for the Nulaxy C1 now.", screen: "tab", target: "amazon.com" },
      answer: null,
    },
    user("errands", ago(1710), "Book a dentist cleaning next week, afternoons."),
    steps("errands", ago(1695), "Signed in to Zocdoc with Chitti's passkey", "Added it to Calendar"),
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
    {
      type: "tidy.proposed",
      proposal: {
        id: id(),
        kind: "merge",
        factIds: [facts[3], facts[2]].map((e) => (e?.type === "fact.added" ? e.fact.id : "")),
        text: "Likes short replies; reads on his phone between classes.",
        reason: "Both say he wants short answers.",
        at: now,
      },
    },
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
