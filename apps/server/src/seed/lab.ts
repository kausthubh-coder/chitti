import type { Bot, ChatItem, EventBody } from "@chitti/core/protocol";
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

  return [
    ...bots.map((b): EventBody => ({ type: "bot.created", bot: b })),
    ...items.map((item): EventBody => ({ type: "item.added", item })),
    { type: "turn.started", botId: "research", turnId: "seed-turn", harness: "codex" },
  ];
}

export function seedLab(log: EventLog) {
  log.append(...labEvents());
}
