import { expect, test } from "bun:test";
import {
  activityData,
  activityFor,
  alertData,
  alertFor,
  messageData,
  messageNotice,
  newAlerts,
  PRIVATE_MESSAGE,
  watchTurns,
} from "./notify.logic.ts";
import type { Bot, Card, ChatItem, ChatItemOf, ChittiEvent, EventBody } from "./protocol.ts";
import { applyEvent, emptyState } from "./state.logic.ts";

const bot = (id: string, color: Bot["color"], blob = 0): Bot => ({
  id,
  color,
  blob,
  about: "",
  task: "",
  apps: [],
  skills: [],
  createdAt: 0,
});
const replay = (bodies: EventBody[]) =>
  bodies.reduce((s, b, i) => applyEvent(s, { ...b, seq: i + 1, at: 1000 + i } as ChittiEvent), emptyState());
const card = (botId: string, id: string, c: Card): EventBody => ({
  type: "item.added",
  item: { kind: "card", id, botId, at: 5000, answer: null, card: c },
});
const pay: Card = {
  type: "approval",
  action: "pay",
  title: "Pay $12.20 to renew kausthubh.dev?",
  rows: [
    ["For", "kausthubh.dev, 1 year"],
    ["Card", "Visa ending 4242"],
  ],
  confirm: "Pay $12.20",
  decline: "Not now",
};

test("when one bot needs him the live card leads with it, by name, and carries that card's buttons", () => {
  const s = replay([
    { type: "bot.created", bot: bot("infra", "teal", 1) },
    { type: "bot.created", bot: bot("research", "purple", 1) },
    { type: "bot.created", bot: bot("errands", "green") },
    { type: "turn.started", botId: "research", turnId: "t", harness: "codex" },
    card("infra", "c1", pay),
  ]);
  const live = activityFor(s);
  expect(live).toEqual({
    active: true,
    mood: "need",
    title: "infra needs you",
    text: "Pay $12.20 to renew kausthubh.dev? research is still on it.",
    lines: [
      { botId: "infra", name: "infra", text: "Pay $12.20 to renew kausthubh.dev?" },
      { botId: "research", name: "research", text: "thinking…" },
    ],
    chip: "infra",
    faces: [
      { color: "teal", blob: 1, mood: "need" },
      { color: "purple", blob: 1, mood: "work" },
    ],
    since: 1003,
    path: "/b/infra",
    card: alertFor(s, "infra"),
  });
  expect(alertFor(s, "infra")).toEqual({
    id: "c1",
    botId: "infra",
    itemId: "c1",
    kind: "approval",
    name: "infra",
    face: { color: "teal", blob: 1, mood: "need" },
    badge: "💳",
    title: "Pay $12.20 to renew kausthubh.dev?",
    body: "For: kausthubh.dev, 1 year\nCard: Visa ending 4242",
    path: "/b/infra",
    actions: [
      { type: "open", label: "Pay $12.20", path: "/approve/infra/c1" },
      { type: "answer", label: "Not now", answer: { type: "decline" } },
    ],
    picture: null,
  });
  expect(alertFor(s, "errands")).toBeNull();
  expect(activityData(live)).toEqual({
    chitti_kind: "activity",
    active: "true",
    mood: "need",
    title: "infra needs you",
    text: "Pay $12.20 to renew kausthubh.dev? research is still on it.",
    chip: "infra",
    since: "1003",
    path: "/b/infra",
    line_0: "infra\tPay $12.20 to renew kausthubh.dev?",
    line_1: "research\tthinking…",
    face_0: "teal\t1\tneed",
    face_1: "purple\t1\twork",
    bot_id: "infra",
    item_id: "c1",
    actions: JSON.stringify(alertFor(s, "infra")!.actions),
  });
  const renamed = applyEvent(s, {
    type: "bot.updated",
    botId: "infra",
    patch: { name: "Infra desk" },
    seq: 99,
    at: 3000,
  });
  expect(activityFor(renamed)).toMatchObject({ title: "Infra desk needs you", chip: "Infra desk" });
  expect(alertFor(renamed, "infra")).toMatchObject({ name: "Infra desk" });
});

test("one bot at work shows what it is doing in the chat header's words; several share one card", () => {
  const one = replay([
    { type: "bot.created", bot: bot("school", "blue") },
    { type: "turn.started", botId: "school", turnId: "t", harness: "claude" },
    {
      type: "item.added",
      item: {
        kind: "steps",
        id: "s1",
        botId: "school",
        at: 5000,
        open: true,
        steps: [{ kind: "browse", title: "Finding Problem Set 4 on Moodle" }],
      },
    },
  ]);
  expect(activityFor(one)).toMatchObject({
    mood: "work",
    title: "school is browsing…",
    text: "Finding Problem Set 4 on Moodle…",
    lines: [],
    chip: "school",
    faces: [{ color: "blue", blob: 0, mood: "work" }],
    path: "/b/school",
    card: null,
  });
  const three = replay([
    { type: "bot.created", bot: bot("school", "blue") },
    { type: "bot.created", bot: bot("research", "purple", 1) },
    { type: "bot.created", bot: bot("inbox", "orange", 2) },
    { type: "turn.started", botId: "school", turnId: "a", harness: "claude" },
    { type: "turn.started", botId: "research", turnId: "b", harness: "claude" },
    { type: "turn.started", botId: "inbox", turnId: "c", harness: "claude" },
  ]);
  expect(activityFor(three)).toMatchObject({
    title: "3 bots are on it",
    text: "inbox, research and school",
    chip: "3 on it",
    since: 1003,
    path: "/",
    lines: [
      { name: "inbox", text: "thinking…" },
      { name: "research", text: "thinking…" },
      { name: "school", text: "thinking…" },
    ],
  });
  expect(activityFor(replay([{ type: "bot.created", bot: bot("errands", "green") }]))).toMatchObject({
    active: false,
    title: "All caught up",
    since: 0,
  });
});

test("every card's alert says what the bot needs by name and offers the buttons that answer it", () => {
  const cards: [string, Card][] = [
    ["login", { type: "login", host: "moodle.school.edu", site: "Moodle" }],
    ["code", { type: "login-code", host: "moodle.school.edu", site: "Moodle", sentTo: "•••• 4821" }],
    ["duo", { type: "login-phone", host: "api-1.duosecurity.com", site: "Moodle", number: "47" }],
    ["push", { type: "login-phone", host: "accounts.google.com", site: "Google" }],
    ["allow", { type: "login-permission", host: "moodle.school.edu", site: "Moodle", itemId: "op1", owner: "inbox" }],
    ["phone", { type: "phone-access", plugin: "messages", action: "read your recent texts" }],
    ["stuck", { type: "blocked", reason: "Moodle wants a Duo check.", screen: "tab", target: "moodle.school.edu" }],
    [
      "ask",
      {
        type: "question",
        prompt: "Unsubscribe from which?",
        options: [
          { key: "A", label: "Medium Daily Digest" },
          { key: "B", label: "Keep them all" },
        ],
      },
    ],
    [
      "send",
      {
        type: "approval",
        action: "send",
        title: "Send the reply to Prof. Lee?",
        rows: [["To", "lee@school.edu"]],
        confirm: "Send",
        decline: "Not now",
      },
    ],
  ];
  const seen = cards.map(([id, c]) => {
    const s = replay([{ type: "bot.created", bot: bot("school", "blue") }, card("school", id, c)]);
    const { title, body, badge, actions, picture } = alertFor(s, "school")!;
    return { id, title, body, badge, actions, picture };
  });
  expect(seen).toEqual([
    {
      id: "login",
      title: "school needs your Moodle password",
      body: "You type it. school never sees it.",
      badge: "🔑",
      actions: [
        { type: "open", label: "Sign in", path: "/sign-in/school/login" },
        { type: "answer", label: "Not now", answer: { type: "dismissed" } },
      ],
      picture: null,
    },
    {
      id: "code",
      title: "school needs the Moodle code",
      body: "Sent to •••• 4821",
      badge: "🔢",
      actions: [
        { type: "texted-code" },
        { type: "open", label: "Type it", path: "/card/school/code" },
        { type: "answer", label: "Not now", answer: { type: "dismissed" } },
      ],
      picture: null,
    },
    {
      id: "duo",
      title: "Tap 47 on your phone",
      body: "school is signing in to Moodle.",
      badge: "📱",
      actions: [
        { type: "app", label: "Open Duo", app: "com.duosecurity.duomobile", path: "/b/school" },
        { type: "open", label: "Open chat", path: "/b/school" },
      ],
      picture: null,
    },
    {
      id: "push",
      title: "Approve the sign-in on your phone",
      body: "school is signing in to Google.",
      badge: "📱",
      actions: [{ type: "open", label: "Open chat", path: "/b/school" }],
      picture: null,
    },
    {
      id: "allow",
      title: "school wants to use your Moodle login",
      body: "The one saved for moodle.school.edu.",
      badge: "🔐",
      actions: [
        { type: "answer", label: "Once", answer: { type: "login-permission", decision: "once" } },
        { type: "answer", label: "Always", answer: { type: "login-permission", decision: "always" } },
        { type: "answer", label: "No", answer: { type: "login-permission", decision: "no" } },
      ],
      picture: null,
    },
    {
      id: "phone",
      title: "school wants to read your recent texts",
      body: "It uses Text messages on your phone.",
      badge: "📲",
      actions: [
        { type: "answer", label: "Once", answer: { type: "access", decision: "once" } },
        { type: "answer", label: "Always", answer: { type: "access", decision: "always" } },
        { type: "answer", label: "No", answer: { type: "access", decision: "no" } },
      ],
      picture: null,
    },
    {
      id: "stuck",
      title: "school is stuck on moodle.school.edu",
      body: "Moodle wants a Duo check.",
      badge: "✋",
      actions: [
        { type: "open", label: "Take over", path: "/screen/school?mode=take&item=stuck&screen=tab" },
        { type: "open", label: "Open chat", path: "/b/school" },
      ],
      picture: "/api/bots/school/snapshot.jpg?item=stuck",
    },
    {
      id: "ask",
      title: "Unsubscribe from which?",
      body: "Medium Daily Digest · Keep them all",
      badge: "❓",
      actions: [
        { type: "answer", label: "Medium Daily Digest", answer: { type: "option", key: "A" } },
        { type: "answer", label: "Keep them all", answer: { type: "option", key: "B" } },
      ],
      picture: null,
    },
    {
      id: "send",
      title: "Send the reply to Prof. Lee?",
      body: "school is waiting for your OK.",
      badge: "✉️",
      actions: [
        { type: "answer", label: "Send", answer: { type: "approve" } },
        { type: "answer", label: "Not now", answer: { type: "decline" } },
      ],
      picture: null,
    },
  ]);
  const s = replay([{ type: "bot.created", bot: bot("school", "blue") }, card("school", "stuck", cards[6]![1])]);
  expect(alertData(alertFor(s, "school")!)).toEqual({
    chitti_kind: "alert",
    alert_id: "stuck",
    bot_id: "school",
    item_id: "stuck",
    card_kind: "blocked",
    bot_name: "school",
    face: "blue\t0\tneed",
    badge: "✋",
    title: "school is stuck on moodle.school.edu",
    body: "Moodle wants a Duo check.",
    path: "/b/school",
    actions: JSON.stringify(alertFor(s, "school")!.actions),
    picture: "/api/bots/school/snapshot.jpg?item=stuck",
  });
});

const turnOf = (botId: string, turnId: string, middle: EventBody[], ended: EventBody | null): EventBody[] => [
  { type: "turn.started", botId, turnId, harness: "claude" },
  ...middle,
  ...(ended ? [ended] : []),
];
const said = (botId: string, id: string, text: string, extra: object = {}): EventBody => ({
  type: "item.added",
  item: { kind: "bot", id, botId, at: 1, text, harness: "claude", ...extra },
});
const finishedOf = (events: EventBody[]) => {
  let watch = {};
  const finished = [];
  for (const event of events) {
    const next = watchTurns(watch, event);
    watch = next.watch;
    if (next.finished) finished.push(next.finished);
  }
  return finished;
};
const ended = (
  botId: string,
  turnId: string,
  status: "completed" | "interrupted" | "failed" = "completed",
): EventBody => ({
  type: "turn.ended",
  botId,
  turnId,
  status,
});

test("a turn that ends with a new message finishes on its last message; one with only a card, a handoff answer, or nothing stays quiet", () => {
  expect(
    finishedOf([
      ...turnOf(
        "inbox",
        "t1",
        [said("inbox", "m1", "Looking."), said("inbox", "m2", "Cleared 40 promos.")],
        ended("inbox", "t1"),
      ),
      ...turnOf(
        "school",
        "t2",
        [card("school", "c1", { type: "blocked", reason: "Duo", screen: "tab", target: null })],
        ended("school", "t2"),
      ),
      ...turnOf(
        "errands",
        "t3",
        [{ type: "handoff.answered", handoffId: "h1", text: "Booked." }],
        ended("errands", "t3"),
      ),
      ...turnOf("infra", "t4", [], ended("infra", "t4")),
    ]),
  ).toEqual([{ botId: "inbox", itemId: "m2" }]);
});

test("a stopped, failed or cut-off turn never finishes, but a stopped turn picked up again with a new message does", () => {
  expect(
    finishedOf([
      ...turnOf(
        "inbox",
        "t1",
        [said("inbox", "m1", "Half done."), { type: "turn.stopped", botId: "inbox", turnId: "t1" }],
        ended("inbox", "t1", "interrupted"),
      ),
      ...turnOf("inbox", "t2", [said("inbox", "m2", "Oops.")], ended("inbox", "t2", "failed")),
      ...turnOf("inbox", "t3", [said("inbox", "m3", "Working.")], ended("inbox", "t3", "interrupted")),
      ...turnOf(
        "inbox",
        "t4",
        [said("inbox", "m4", "On it."), { type: "turn.stopped", botId: "inbox", turnId: "t4" }],
        null,
      ),
      ...turnOf("inbox", "t4", [said("inbox", "m5", "Done after all.")], ended("inbox", "t4")),
    ]),
  ).toEqual([{ botId: "inbox", itemId: "m5" }]);
});

test("a turn that leaves a card waiting on him buzzes only for the card; once he answers it, the turn's message buzzes", () => {
  const ask: Card = { type: "question", prompt: "Which flight?", options: [{ key: "a", label: "7am" }] };
  expect(
    finishedOf([
      ...turnOf(
        "inbox",
        "t1",
        [card("inbox", "c1", ask), said("inbox", "m1", "The question is up for him.")],
        ended("inbox", "t1"),
      ),
      ...turnOf(
        "inbox",
        "t2",
        [
          card("inbox", "c2", ask),
          { type: "card.answered", botId: "inbox", itemId: "c2", answer: { type: "option", key: "a" } },
          said("inbox", "m2", "Booked the 7am."),
        ],
        ended("inbox", "t2"),
      ),
      ...turnOf(
        "inbox",
        "t3",
        [
          card("inbox", "c3", { type: "watch", screen: "tab", target: null, note: "Browsing" }),
          said("inbox", "m3", "Looked."),
        ],
        ended("inbox", "t3"),
      ),
    ]),
  ).toEqual([
    { botId: "inbox", itemId: "m2" },
    { botId: "inbox", itemId: "m3" },
  ]);
});

test("a harness switch inside one turn keeps the message it already posted", () => {
  expect(
    finishedOf([
      ...turnOf("research", "t1", [said("research", "m1", "Here are three papers.")], null),
      { type: "turn.started", botId: "research", turnId: "t1", harness: "codex" },
      ended("research", "t1"),
    ]),
  ).toEqual([{ botId: "research", itemId: "m1" }]);
});

test("a turn that started before Chitti was watching finishes nothing, so a restart never buzzes for an old turn", () => {
  expect(finishedOf([said("inbox", "m1", "Cleared 40."), ended("inbox", "t1")])).toEqual([]);
});

test("the push says only which bot and which message; the phone reads the words from the Mac, hidden when they look private", () => {
  const s = replay([
    { type: "bot.created", bot: { ...bot("inbox", "orange", 2), name: "Postie" } },
    said("inbox", "m1", "**Cleared** 40 promos.\n\n- Kept the Amazon receipt"),
    said("inbox", "m2", "Your Moodle verification code is 482913."),
    said("inbox", "m3", "x".repeat(300)),
  ]);
  expect(messageData(s, { botId: "inbox", itemId: "m1" }, 42)).toEqual({
    chitti_kind: "message",
    bot_id: "inbox",
    item_id: "m1",
    bot_name: "Postie",
    seq: "42",
  });
  expect(messageNotice(s, "inbox", "m1")).toEqual({
    title: "Postie",
    body: "Cleared 40 promos.\nKept the Amazon receipt",
    face: "orange\t2\tdone",
  });
  expect(messageNotice(s, "inbox", "m2")?.body).toBe(PRIVATE_MESSAGE);
  expect(messageNotice(s, "inbox", "m3")?.body).toBe(`${"x".repeat(239)}…`);
  expect(messageNotice(s, "inbox", "missing")).toBeNull();
  expect(messageNotice(s, "nobody", "m1")).toBeNull();
});

test("when several bots need him the card counts them and shows the first one's ask, with the rest listed below", () => {
  const s = replay([
    { type: "bot.created", bot: bot("school", "blue") },
    { type: "bot.created", bot: bot("inbox", "orange", 2) },
    { type: "bot.created", bot: bot("infra", "teal", 1) },
    { type: "bot.created", bot: bot("research", "purple", 1) },
    { type: "turn.started", botId: "research", turnId: "t", harness: "codex" },
    {
      type: "item.added",
      item: {
        kind: "steps",
        id: "s1",
        botId: "research",
        at: 4000,
        open: false,
        steps: [{ kind: "search", title: "Saved 4 picks so far" }],
      },
    },
    card("infra", "c1", pay),
    card("inbox", "c2", {
      type: "question",
      prompt: "Unsubscribe from which?",
      options: [
        { key: "A", label: "All" },
        { key: "B", label: "None" },
      ],
    }),
    card("school", "c3", { type: "login", host: "moodle.school.edu", site: "Moodle" }),
  ]);
  expect(activityFor(s)).toMatchObject({
    title: "3 bots need you",
    text: "Sign in to Moodle",
    chip: "3 need you",
    lines: [
      { name: "school", text: "Sign in to Moodle" },
      { name: "inbox", text: "Unsubscribe from which?" },
      { name: "infra", text: "Pay $12.20 to renew kausthubh.dev?" },
      { name: "research", text: "thinking… Saved 4 picks so far" },
    ],
    card: { botId: "school", itemId: "c3" },
  });
});

test("email and merge alerts say what goes out, not just that the bot is waiting", () => {
  const cards: [string, Card][] = [
    [
      "email",
      {
        type: "approval",
        action: "send",
        title: "Ask Professor Lee for an extension?",
        rows: [],
        about: {
          kind: "email",
          email: {
            from: null,
            to: ["lee@ncsu.edu"],
            cc: [],
            subject: "PS4 extension",
            body: "Could I have until Friday?",
          },
        },
        confirm: "Send",
        decline: "Don't",
      },
    ],
    [
      "merge",
      {
        type: "approval",
        action: "merge",
        title: "Merge PR #42 into main?",
        rows: [],
        about: {
          kind: "pr",
          thread: "Dark mode",
          pr: {
            repo: "k/kriyan",
            number: 42,
            title: "Dark mode toggle",
            url: "https://github.com/k/kriyan/pull/42",
            head: "dark",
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
    ],
  ];
  const seen = cards.map(([id, c]) => {
    const s = replay([{ type: "bot.created", bot: bot("cto", "pink") }, card("cto", id, c)]);
    const { body, badge, actions } = alertFor(s, "cto")!;
    return { body, badge, approve: actions[0] };
  });
  expect(seen).toEqual([
    {
      body: "To lee@ncsu.edu: PS4 extension",
      badge: "✉️",
      approve: { type: "answer", label: "Send", answer: { type: "approve" } },
    },
    {
      body: "Dark mode toggle · +186 −23 · 1 of 3 checks running",
      badge: "🔀",
      approve: { type: "answer", label: "Merge #42", answer: { type: "approve" } },
    },
  ]);
});

test("a question with more options than fit shows the first two and More, which opens the card in a sheet", () => {
  const s = replay([
    { type: "bot.created", bot: bot("inbox", "orange", 2) },
    card("inbox", "q1", {
      type: "question",
      prompt: "Unsubscribe from which?",
      options: ["Medium", "LinkedIn", "Product Hunt", "All three", "Keep them all"].map((label, i) => ({
        key: "ABCDE"[i]!,
        label,
      })),
    }),
    card("inbox", "c1", { type: "login-code", host: "accounts.google.com", site: "Google", sentTo: "k••@gmail.com" }),
  ]);
  const ask = applyEvent(s, {
    type: "card.answered",
    botId: "inbox",
    itemId: "c1",
    answer: { type: "dismissed" },
    seq: 50,
    at: 6000,
  });
  expect(alertFor(ask, "inbox")!.actions).toEqual([
    { type: "answer", label: "Medium", answer: { type: "option", key: "A" } },
    { type: "answer", label: "LinkedIn", answer: { type: "option", key: "B" } },
    { type: "open", label: "More", path: "/card/inbox/q1" },
  ]);
  expect(alertFor(s, "inbox")!.actions).toEqual([
    { type: "open", label: "Type it", path: "/card/inbox/c1" },
    { type: "answer", label: "Not now", answer: { type: "dismissed" } },
  ]);
});

test("a bot waiting on another bot's answer stays on the phone as talking to it", () => {
  const s = replay([
    { type: "bot.created", bot: bot("errands", "green") },
    { type: "bot.created", bot: bot("school", "blue") },
    { type: "handoff.asked", handoff: { id: "h1", from: "errands", to: "school", task: "Class times this week?" } },
  ]);
  expect(activityFor(s)).toMatchObject({
    active: true,
    mood: "work",
    title: "errands is talking to school…",
    text: "",
    chip: "errands",
  });
});

const NOW = 1_000_000;
const added = (item: ChatItem): EventBody => ({ type: "item.added", item });
const ask = (id: string, at: number): ChatItemOf<"card"> => ({
  kind: "card",
  id,
  botId: "inbox",
  at,
  answer: null,
  card: pay,
});

test("a catch-up never buzzes for a card that was answered while he was away", () => {
  const state = replay([
    { type: "bot.created", bot: bot("inbox", "blue") },
    added(ask("c1", NOW - 5_000)),
    { type: "card.answered", botId: "inbox", itemId: "c1", answer: { type: "approve" } },
  ]);
  expect(newAlerts(state, new Set(), NOW)).toEqual([]);
});

test("a catch-up buzzes for a fresh card still waiting, even with notes after it, and skips one past its minute", () => {
  const card = ask("c1", NOW - 5_000);
  const fresh = replay([
    { type: "bot.created", bot: bot("inbox", "blue") },
    added(card),
    added({ kind: "note", id: "n1", botId: "inbox", at: NOW - 4_000, text: "Waiting for you." }),
  ]);
  expect(newAlerts(fresh, new Set(), NOW)).toEqual([card]);
  expect(newAlerts(fresh, new Set(["c1"]), NOW)).toEqual([]);

  const old = replay([{ type: "bot.created", bot: bot("inbox", "blue") }, added(ask("c2", NOW - 61_000))]);
  expect(newAlerts(old, new Set(), NOW)).toEqual([]);
});

test("a catch-up buzzes for each fresh card one bot posted while he was away, oldest first, each with its own alert", () => {
  const first = ask("c1", NOW - 8_000);
  const second = ask("c2", NOW - 3_000);
  const state = replay([{ type: "bot.created", bot: bot("inbox", "blue") }, added(first), added(second)]);
  expect(newAlerts(state, new Set(), NOW)).toEqual([first, second]);
  expect(alertFor(state, "inbox", first)?.itemId).toBe("c1");
  expect(alertFor(state, "inbox")?.itemId).toBe("c2");
});

test("webhook setup posts a one-time alert to open the chat without putting the bot in needs you", () => {
  const setup: ChatItemOf<"card"> = {
    kind: "card",
    id: "setup",
    botId: "inbox",
    at: NOW - 1_000,
    answer: null,
    card: { type: "webhook-secret", routineId: "routine", webhookId: "hook", url: "https://chitti.test/webhooks/hook" },
  };
  const state = replay([{ type: "bot.created", bot: bot("inbox", "blue") }, added(setup)]);
  const alerts = newAlerts(state, new Set(), NOW);
  expect(alerts).toEqual([setup]);
  expect(alertFor(state, "inbox", alerts[0])).toMatchObject({
    title: "Webhook setup",
    body: "Open Chitti to copy the signing secret.",
    actions: [{ type: "open", label: "Open", path: "/b/inbox" }],
  });
  expect(newAlerts(state, new Set(["setup"]), NOW)).toEqual([]);
  expect(activityFor(state).active).toBe(false);
});
