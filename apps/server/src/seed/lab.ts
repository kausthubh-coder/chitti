import type { Bot, ChatItem, EventBody } from "@chitti/core/protocol";
import type { EventLog } from "../events/eventLog.ts";

const today = (h: number, m: number, now: number) => {
  const d = new Date(now);
  d.setHours(h, m, 0, 0);
  return Math.min(d.getTime(), now - 60_000);
};

export function labEvents(now = Date.now()): EventBody[] {
  const at = (h: number, m: number) => today(h, m, now);
  const yesterday = (h: number, m: number) => today(h, m, now) - 86_400_000;
  const bots: Bot[] = [
    {
      id: "school",
      color: "blue",
      blob: 0,
      about: "Handles Moodle: finds work, uploads it, asks before submitting.",
      task: "Problem Set 4",
      apps: ["drive", "gmail", "moodle"],
      prefers: "codex",
      createdAt: at(8, 0) - 20 * 86_400_000,
    },
    {
      id: "infra",
      color: "teal",
      blob: 1,
      about: "Looks after your domains, servers and accounts.",
      task: "kausthubh.dev",
      apps: ["cf", "github"],
      prefers: "codex",
      createdAt: at(8, 0) - 18 * 86_400_000,
    },
    {
      id: "inbox",
      color: "orange",
      blob: 2,
      about: "Keeps Gmail tidy every morning.",
      task: "Morning cleanup",
      apps: ["gmail", "cal"],
      prefers: "claude",
      createdAt: at(8, 0) - 15 * 86_400_000,
    },
    {
      id: "research",
      color: "purple",
      blob: 1,
      about: "Finds and compares things to buy.",
      task: "Laptop stand",
      apps: ["notion", "chrome"],
      prefers: "codex",
      createdAt: at(8, 0) - 9 * 86_400_000,
    },
    {
      id: "errands",
      color: "green",
      blob: 0,
      about: "Books appointments and small chores.",
      task: "Dentist",
      apps: ["cal", "chrome"],
      prefers: "codex",
      createdAt: at(8, 0) - 6 * 86_400_000,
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
    user("school", at(14, 52), "Submit problem set 4 for Econ 201 on Moodle when it's ready. The PDF is in Drive."),
    steps("school", at(14, 53), "Searched Drive", "Read PS4_final.pdf"),
    bot("school", at(14, 54), "Found it. All 5 questions are answered, so I'm signing in to Moodle."),
    steps("school", at(15, 2), "Opened Moodle in Chrome", "1Password filled your school login"),
    {
      kind: "card",
      id: id(),
      botId: "school",
      at: at(15, 4),
      card: { type: "blocked", reason: "Moodle wants a Duo check.", screen: "tab", target: "moodle.school.edu" },
      answer: null,
    },
    user("infra", at(2, 40), "Renew kausthubh.dev before it lapses."),
    steps("infra", at(2, 44), "Checked Cloudflare Registrar"),
    bot("infra", at(2, 50), "It expires Thursday. A year costs $12.20 on the Visa in 1Password."),
    {
      kind: "card",
      id: id(),
      botId: "infra",
      at: at(2, 51),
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
    bot("inbox", at(7, 0), "Morning! I archived 28 threads.", "claude"),
    bot(
      "inbox",
      at(7, 1),
      "Three senders mail you every day, and you haven't opened any of them in 60 days.",
      "claude",
    ),
    {
      kind: "card",
      id: id(),
      botId: "inbox",
      at: at(7, 2),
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
    user("research", at(13, 30), 'Find me a laptop stand under $40 that fits a 14" MacBook.'),
    steps("research", at(13, 40), "Searched Amazon and RTINGS", "Saved 4 picks so far"),
    {
      kind: "card",
      id: id(),
      botId: "research",
      at: at(13, 45),
      card: { type: "watch", note: "Reading reviews for the Nulaxy C1 now.", screen: "tab", target: "amazon.com" },
      answer: null,
    },
    user("errands", yesterday(10, 40), "Book a dentist cleaning next week, afternoons."),
    steps("errands", yesterday(10, 55), "Signed in to Zocdoc with Chitti's passkey", "Added it to Calendar"),
    bot("errands", yesterday(11, 2), "Booked Tue Oct 28 at 4:30 with Dr. Patel. It's on your calendar."),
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
