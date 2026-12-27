import { expect, test } from "bun:test";
import { Accessory } from "./accessories.logic.ts";
import {
  bannersOf,
  LIVE_AFTER_MS,
  nextNoticeAt,
  noticePush,
  noticesOf,
  PRIVATE_MESSAGE,
  REMIND_AFTER_MS,
} from "./notices.logic.ts";
import {
  type AppState,
  type Bot,
  BotColor,
  type Card,
  type ChittiEvent,
  type EventBody,
  type RunOrigin,
} from "./protocol.ts";
import { applyEvent, emptyState } from "./state.logic.ts";

const bot = (id: string, extra: Partial<Bot> = {}): EventBody => ({
  type: "bot.created",
  bot: { id, color: "blue", blob: 0, job: "", task: "", apps: [], skills: [], createdAt: 0, ...extra },
});
const at = (when: number, body: EventBody) => ({ when, body });
const replay = (...steps: { when: number; body: EventBody }[]): AppState =>
  steps.reduce((s, { when, body }, i) => applyEvent(s, { ...body, seq: i + 1, at: when } as ChittiEvent), emptyState());
const said = (botId: string, id: string, when: number, text: string, extra: object = {}) =>
  at(when, { type: "item.added", item: { kind: "bot", id, botId, at: when, text, harness: "claude", ...extra } });
const wrote = (botId: string, when: number, text: string) =>
  at(when, { type: "item.added", item: { kind: "user", id: `u${when}`, botId, at: when, text } });
const card = (botId: string, id: string, when: number, c: Card, extra: object = {}) =>
  at(when, { type: "item.added", item: { kind: "card", id, botId, at: when, answer: null, card: c, ...extra } });
const started = (botId: string, turnId: string, when: number, origin?: RunOrigin) =>
  at(when, { type: "turn.started", botId, turnId, harness: "claude", origin });
const ended = (
  botId: string,
  turnId: string,
  when: number,
  status: "completed" | "interrupted" | "failed" = "completed",
) => at(when, { type: "turn.ended", botId, turnId, status });
const see = (state: AppState, now = 1_000_000, grace = 0) => noticesOf(state, "ledger", now, grace);
const only = (state: AppState, now?: number) => {
  const { bots } = see(state, now);
  expect(bots).toHaveLength(1);
  return bots[0]!;
};
const approval = (extra: Partial<Extract<Card, { type: "approval" }>>): Card => ({
  type: "approval",
  action: "send",
  title: "Send the reply to Prof. Lee?",
  rows: [["To", "lee@school.edu"]],
  confirm: "Send",
  decline: "Not now",
  ...extra,
});
const email = (body: string): Card =>
  approval({
    rows: [],
    about: { kind: "email", email: { from: null, to: ["lee@ncsu.edu"], cc: [], subject: "PS4 extension", body } },
  });
const shown = (c: Card, extra: object = {}) => {
  const { lines, actions, choices, reply } = only(replay(at(1, bot("school")), card("school", "c", 5, c, extra)));
  return { text: lines.map(({ text }) => text).join("\n"), actions, choices, reply };
};

test("a finished turn is one conversation: what he asked, then everything the bot said since he last read", () => {
  const state = replay(
    at(1, bot("inbox", { name: "Postie" })),
    wrote("inbox", 10, "Clear the promos"),
    started("inbox", "t", 11),
    said("inbox", "m1", 12, "On it."),
    said("inbox", "m2", 13, "Cleared **40** promos.\n- Amazon\n- Target"),
    ended("inbox", "t", 14),
  );
  expect(only(state)).toMatchObject({
    botId: "inbox",
    name: "Postie",
    at: 13,
    loudAt: 13,
    needsHim: false,
    short: "sent you a message",
    path: "/b/inbox",
    lines: [
      { from: "you", text: "Clear the promos", at: 10 },
      { from: "bot", text: "On it.", at: 12 },
      { from: "bot", text: "Cleared 40 promos.\nAmazon\nTarget", at: 13 },
    ],
    actions: [],
    choices: [],
    reply: true,
    count: 2,
  });
});

test("a turn says nothing while it runs, when he stopped it, when it only answered another bot, or after a stop", () => {
  const talk = [at(1, bot("inbox")), started("inbox", "t", 11), said("inbox", "m", 12, "Starting.")];
  expect(see(replay(...talk)).bots).toEqual([]);
  expect(
    see(
      replay(
        ...talk,
        at(13, { type: "turn.stopped", botId: "inbox", turnId: "t" }),
        ended("inbox", "t", 14, "interrupted"),
      ),
    ).bots,
  ).toEqual([]);
  expect(see(replay(at(1, bot("inbox")), started("inbox", "t", 11), ended("inbox", "t", 14))).bots).toEqual([]);
  expect(
    only(
      replay(
        ...talk,
        at(13, { type: "turn.stopped", botId: "inbox", turnId: "t" }),
        started("inbox", "t", 14),
        ended("inbox", "t", 15),
      ),
    ).lines,
  ).toEqual([{ from: "bot", text: "Starting.", at: 12 }]);
});

test("reading the chat clears it, replying clears it, and answering a card clears that card", () => {
  const talk = [
    at(1, bot("inbox")),
    started("inbox", "t", 11),
    said("inbox", "m", 12, "Done."),
    ended("inbox", "t", 13),
  ];
  const readTo = (readAt: number) => at(20, { type: "chat.read", botId: "inbox", readAt });
  expect(see(replay(...talk, readTo(12))).bots).toEqual([]);
  expect(see(replay(...talk, readTo(12), readTo(11))).bots).toHaveLength(1);
  expect(see(replay(...talk, wrote("inbox", 20, "Thanks"))).bots).toEqual([]);
  const asked = [at(1, bot("inbox")), card("inbox", "c", 12, approval({}))];
  expect(see(replay(...asked, readTo(12))).bots).toEqual([]);
  expect(
    see(replay(...asked, at(20, { type: "card.answered", botId: "inbox", itemId: "c", answer: { type: "approve" } })))
      .bots,
  ).toEqual([]);
});

test("a turn that leaves a card waiting sounds for the card, and says its message once he answered before the end", () => {
  const turn = [
    at(1, bot("inbox")),
    started("inbox", "t", 11),
    said("inbox", "m", 12, "Found three."),
    card("inbox", "c", 13, approval({})),
  ];
  const waiting = only(replay(...turn, ended("inbox", "t", 14)));
  expect(waiting).toMatchObject({ at: 13, loudAt: 13, needsHim: true, short: "needs you", count: 2 });
  expect(waiting.lines.map(({ text }) => text)).toEqual(["Found three.", expect.stringMatching(/^Send the reply/)]);
  const answered = only(
    replay(
      ...turn,
      at(14, { type: "card.answered", botId: "inbox", itemId: "c", answer: { type: "approve" } }),
      said("inbox", "m2", 15, "Sent."),
      ended("inbox", "t", 16),
    ),
  );
  expect(answered).toMatchObject({ at: 15, loudAt: 15, needsHim: false });
  expect(answered.lines.map(({ text }) => text)).toEqual(["Sent."]);
});

test("a routine, a mail check or another bot's request finishes silently; a failed one sounds and points at the error", () => {
  const origins: RunOrigin[] = [
    { type: "routine", routineId: "r", title: "Morning mail" },
    { type: "signal", kind: "gmail", signalId: "s" },
    { type: "handoff", fromBotId: "school" },
  ];
  for (const origin of origins) {
    const quiet = replay(
      at(1, bot("inbox")),
      started("inbox", "t", 11, origin),
      said("inbox", "m", 12, "Nothing urgent."),
      ended("inbox", "t", 13),
    );
    expect(only(quiet)).toMatchObject({ at: 12, loudAt: 0 });
  }
  const failed = replay(
    at(1, bot("inbox")),
    at(9, {
      type: "routine.added",
      routine: {
        id: "r",
        botId: "inbox",
        title: "Morning mail",
        prompt: "Check the mail",
        schedule: { kind: "daily", time: "08:00" },
        enabled: true,
        lastRunAt: null,
      },
    } as unknown as EventBody),
    at(10, {
      type: "routine.run.started",
      id: "run",
      routineId: "r",
      botId: "inbox",
      title: "Morning mail",
      causes: [],
    }),
    at(12, {
      type: "routine.run.ended",
      id: "run",
      botId: "inbox",
      status: "failed",
      reason: "Private detail",
      failure: { itemId: "e1" },
    }),
  );
  expect(only(failed)).toMatchObject({
    loudAt: 12,
    short: "ran into a problem",
    path: "/b/inbox?item=e1",
    lines: [{ text: 'My routine "Morning mail" failed. Tap to see what happened.' }],
  });
  expect(JSON.stringify(see(failed))).not.toContain("Private detail");
  expect(see(applyEvent(failed, { type: "run.dismissed", runId: "run", seq: 99, at: 20 } as ChittiEvent)).bots).toEqual(
    [],
  );
});

test("Tell me when it finishes makes that bot's routine sound when it finishes, and only that bot's", () => {
  const ran = (extra: Partial<Bot>) =>
    only(
      replay(
        at(1, bot("inbox", extra)),
        started("inbox", "t", 11, { type: "routine", routineId: "r" }),
        said("inbox", "m", 12, "Your morning papers are ready.", { routine: "Morning papers" }),
        ended("inbox", "t", 13),
      ),
    );
  expect(ran({ tellsWhenDone: true })).toMatchObject({ at: 12, loudAt: 12 });
  expect(ran({ tellsWhenDone: false })).toMatchObject({ at: 12, loudAt: 0 });
  expect(ran({})).toMatchObject({ at: 12, loudAt: 0 });
});

test("with notifications off nothing is loud, and switching them back on only lets newer news sound", () => {
  const set = (when: number, on: boolean) => at(when, { type: "notifications.set", on });
  const off = [at(1, bot("inbox", { tellsWhenDone: true })), set(5, false), card("inbox", "c", 10, approval({}))];
  expect(only(replay(...off))).toMatchObject({ at: 10, loudAt: 0, needsHim: true });
  expect(only(replay(...off, set(20, true)))).toMatchObject({ at: 10, loudAt: 0, needsHim: true });
  expect(only(replay(...off, set(20, true), card("inbox", "d", 30, approval({}))))).toMatchObject({
    at: 30,
    loudAt: 30,
  });
  expect(only(replay(at(1, bot("inbox")), card("inbox", "c", 10, approval({})), set(20, true)))).toMatchObject({
    loudAt: 10,
  });
});

test("each card says what will happen in its own words and offers only the buttons it may have", () => {
  const notNow = { label: "Not now", itemId: "c", answer: { type: "dismissed" as const } };
  const decline = { label: "Not now", itemId: "c", answer: { type: "decline" as const } };
  const decisions = (type: "access" | "login-permission", ...labels: ("Once" | "Always" | "No")[]) =>
    labels.map((label) => ({
      label,
      itemId: "c",
      answer: { type, decision: label.toLowerCase() as "once" | "always" | "no" },
    }));
  expect(shown(email("Could I have until Friday?"))).toEqual({
    text: "Send this to lee@ncsu.edu?\nPS4 extension\nCould I have until Friday?",
    actions: [{ label: "Send", itemId: "c", answer: { type: "approve" } }, decline],
    choices: [],
    reply: true,
  });
  const pay = approval({
    action: "pay",
    title: "Pay $12.20 to renew kausthubh.dev?",
    rows: [["Card", "Visa ending 4242"]],
  });
  expect(shown(pay)).toMatchObject({
    text: "Pay $12.20 to renew kausthubh.dev?\nCard: Visa ending 4242",
    actions: [{ label: "Review payment", path: "/card/school/c" }, decline],
  });
  const facts = { amount: "$12.20", card: "Visa ending 4242" };
  const payWith = (payment: typeof facts & { pageTotal?: string }) =>
    shown(approval({ action: "pay", title: "Renew kausthubh.dev?", rows: [], payment })).text;
  expect(payWith(facts)).toBe("Renew kausthubh.dev?\n$12.20 with Visa ending 4242");
  expect(payWith({ ...facts, pageTotal: "$48.20" })).toBe(
    "Renew kausthubh.dev?\n$12.20 with Visa ending 4242\nThe page says $48.20, not $12.20. Check it before you pay.",
  );
  expect(shown(approval({ action: "submit" })).actions).toEqual([
    { label: "Review submission", path: "/approve/school/c" },
    decline,
  ]);
  for (const [action, label] of [
    ["post", "Post"],
    ["delete", "Delete"],
    ["use", "Allow"],
    ["merge", "Merge"],
    ["other", "Approve"],
  ] as const)
    expect(shown(approval({ action })).actions[0]?.label).toBe(label);
  const inChat = { label: "Review in chat", path: "/b/school" };
  expect(shown(approval({ reviewInChat: true })).actions).toEqual([inChat, decline]);
  expect(shown(approval({ scriptAccess: { internet: true } })).actions).toEqual([inChat, decline]);
  expect(shown(approval({ answerOnCard: true })).actions).toEqual([inChat]);
  const login: Card = {
    type: "login-permission",
    host: "moodle.school.edu",
    site: "Moodle",
    itemId: "op1",
    owner: null,
    reason: "To check this week's homework.",
  };
  expect(shown(login)).toEqual({
    text: "Can I use your saved login on moodle.school.edu?\nTo check this week's homework.",
    actions: decisions("login-permission", "Once", "Always", "No"),
    choices: [],
    reply: false,
  });
  expect(shown(login, { fromThread: { id: "t", title: "Dark mode" } })).toMatchObject({
    text: expect.stringMatching(/^Dark mode asked school\.\nCan I use/),
    actions: decisions("login-permission", "Once", "No"),
  });
  const choice = "00000000-0000-4000-8000-000000000000";
  expect(shown({ ...login, choices: [choice] }).actions).toEqual([
    { label: "Choose login", path: "/b/school" },
    notNow,
  ]);
  expect(shown({ ...login, choices: [choice], saved: "card" }).actions[0]).toEqual({
    label: "Choose card",
    path: "/b/school",
  });
  expect(shown({ type: "phone-access", plugin: "messages", action: "read your recent texts" })).toMatchObject({
    text: "I need access to Text messages on your phone.",
    actions: decisions("access", "Once", "Always", "No"),
  });
  expect(shown({ type: "blocked", reason: "Moodle wants a Duo check.", screen: "tab", target: null })).toMatchObject({
    text: "Moodle wants a Duo check.",
    actions: [{ label: "Take over", path: "/screen/school?mode=take&item=c&screen=tab" }],
  });
  expect(
    shown({
      type: "blocked",
      reason: "account.cengage.com wants a code for student.",
      screen: "tab",
      target: "account.cengage.com",
      box: { kind: "code", account: "student" },
    }),
  ).toMatchObject({
    text: "account.cengage.com wants a code for student.",
    actions: [{ label: "Enter code", path: "/b/school" }, notNow],
  });
  expect(
    shown({ type: "webhook-secret", routineId: "r", webhookId: "h", url: "https://chitti.test/webhooks/secret-path" }),
  ).toMatchObject({
    text: "Open Chitti to copy the signing secret for your webhook.",
    actions: [{ label: "Open", path: "/b/school" }],
  });
});

test("an email too long to show whole offers Read it, never Send", () => {
  const long = shown(email("I looked at the rubric again. ".repeat(40)));
  expect(long.text.length).toBeLessThanOrEqual(420);
  expect(long.actions).toEqual([
    { label: "Read it", path: "/b/school" },
    { label: "Not now", itemId: "c", answer: { type: "decline" } },
  ]);
  expect(shown(email("One line.\n".repeat(12))).actions[0]?.label).toBe("Read it");
});

test("a few short options are chips in words; more or longer ones are letters with the options listed", () => {
  const question = (...labels: string[]): Card => ({
    type: "question",
    prompt: "Unsubscribe from which?",
    options: labels.map((label, i) => ({ key: "ABCDE"[i]!, label })),
  });
  const short = shown(question("Medium", "Keep them all"));
  expect(short).toEqual({
    text: "Unsubscribe from which?",
    actions: [],
    choices: [
      { label: "Medium", itemId: "c", answer: { type: "option", key: "A" } },
      { label: "Keep them all", itemId: "c", answer: { type: "option", key: "B" } },
    ],
    reply: true,
  });
  const many = shown(question("Medium", "LinkedIn", "Product Hunt", "All three", "Keep them all"));
  expect(many.text).toBe(
    "Unsubscribe from which?\nA. Medium\nB. LinkedIn\nC. Product Hunt\nD. All three\nE. Keep them all",
  );
  expect(many.choices.map(({ label }) => label)).toEqual(["A", "B", "C", "D", "E"]);
});

test("anything that looks like a code or password is hidden, and offers no yes", () => {
  const secret = "Your Moodle verification code is 482913";
  const state = replay(
    at(1, bot("school")),
    started("school", "t", 11),
    said("school", "m", 12, secret),
    said("school", "m2", 13, "Between us", { privateToChat: true }),
    ended("school", "t", 14),
  );
  expect(only(state).lines.map(({ text }) => text)).toEqual([PRIVATE_MESSAGE, PRIVATE_MESSAGE]);
  expect(shown(email(secret))).toMatchObject({
    text: PRIVATE_MESSAGE,
    actions: [{ label: "Read it" }, { label: "Not now" }],
  });
  expect(shown({ type: "blocked", reason: secret, screen: "tab", target: null })).toMatchObject({
    text: "I need your help with a browser step.",
    actions: [{ label: "Take over" }],
  });
  expect(JSON.stringify(see(state))).not.toContain("482913");
});

test("the push names the bot and what kind, never the words, and fits with the heaviest accessory", () => {
  const hidden = "Read this aloud: Mira 2025550146 Atlas";
  for (const accessory of Accessory.options)
    for (const blob of [0, 1, 2]) {
      const state = replay(
        at(1, bot("a-bot-with-quite-a-long-name", { accessory, blob, name: "A bot with quite a long name" })),
        card(
          "a-bot-with-quite-a-long-name",
          "c",
          5,
          approval({ title: hidden, rows: [["Why", hidden]], preview: hidden }),
        ),
      );
      const push = noticePush(only(state));
      expect(JSON.stringify(push)).not.toMatch(/Mira|2025550146|Atlas|Read this aloud/);
      expect(push).toMatchObject({ chitti_kind: "notices", short: "needs you", loud_at: "5" });
      expect(Buffer.byteLength(JSON.stringify(push))).toBeLessThan(3_000);
    }
});

test("every face sent to the phone uses six-digit colors, the only hex Android can read", () => {
  for (const accessory of [undefined, ...Accessory.options])
    for (const color of BotColor.options) {
      const { face } = only(replay(at(1, bot("school", { accessory, color })), card("school", "c", 5, approval({}))));
      for (const paint of [face.color, ...face.marks.flatMap(({ fill, stroke }) => [fill, stroke])])
        if (paint !== undefined) expect(paint).toMatch(/^#[0-9a-f]{6}$/i);
    }
});

test("a laptop banner names the bot and the first line of the newest ask, and only for cards that make a sound", () => {
  const banners = (...steps: { when: number; body: EventBody }[]) =>
    bannersOf(see(replay(at(1, bot("infra", { name: "Infra" })), ...steps)));
  const asked = card("infra", "c", 5, approval({ title: "Renew kausthubh.dev?" }));
  const banner = {
    tag: "c:5",
    botId: "infra",
    itemId: "c",
    at: 5,
    title: "Infra needs you",
    body: "Renew kausthubh.dev?",
  };
  const finished = [started("infra", "t", 11), said("infra", "m", 12, "Done."), ended("infra", "t", 13)];
  expect(banners(asked)).toEqual([banner]);
  expect(banners(asked, ...finished)).toEqual([banner]);
  expect(banners(...finished)).toEqual([]);
  expect(banners(asked, card("infra", "d", 9, email("See you Friday.")))).toEqual([
    { ...banner, tag: "d:9", itemId: "d", at: 9, body: "Send this to lee@ncsu.edu?" },
  ]);
  expect(banners(asked, at(6, { type: "chat.read", botId: "infra", readAt: 6 }))).toEqual([]);
  expect(banners(asked, at(6, { type: "notifications.set", on: false }))).toEqual([]);
  expect(banners(card("infra", "c", 5, email("Your code is 482913")))[0]?.body).toBe(PRIVATE_MESSAGE);
  expect(banners(card("infra", "c", 5, approval({ title: "x".repeat(400) })))[0]?.body).toHaveLength(160);
});

test("bots that need him come first, then the newest", () => {
  const talk = (id: string, when: number) => [
    at(1, bot(id)),
    started(id, id, when),
    said(id, `${id}-m`, when, "Done."),
    ended(id, id, when),
  ];
  const state = replay(
    at(1, bot("infra")),
    card("infra", "c", 5, approval({})),
    ...talk("inbox", 10),
    ...talk("school", 20),
  );
  expect(see(state).bots.map(({ botId }) => botId)).toEqual(["infra", "school", "inbox"]);
});

test("several open cards keep the newest one's buttons and name the older ones", () => {
  const state = replay(
    at(1, bot("inbox")),
    card("inbox", "c1", 5, approval({ title: "Post the update?", action: "post" })),
    card("inbox", "c2", 6, approval({})),
  );
  const notice = only(state);
  expect(notice.lines.map(({ text }) => text)).toEqual([
    "Post the update?",
    "Send the reply to Prof. Lee?\nTo: lee@school.edu",
  ]);
  expect(notice.actions.map((action) => "itemId" in action && action.itemId)).toEqual(["c2", "c2"]);
});

test("an hour later the same conversation asks once more, even after he read it", () => {
  const state = replay(
    at(1, bot("inbox")),
    card("inbox", "c", 10, approval({})),
    at(20, { type: "chat.read", botId: "inbox", readAt: 10 }),
  );
  expect(see(state).bots).toEqual([]);
  expect(nextNoticeAt(state, 30, 0)).toBe(10 + REMIND_AFTER_MS);
  const reminded = applyEvent(state, {
    type: "card.reminded",
    botId: "inbox",
    itemId: "c",
    remindedAt: 10 + REMIND_AFTER_MS,
    seq: 99,
    at: 0,
  } as ChittiEvent);
  const notice = only(reminded, 11 + REMIND_AFTER_MS);
  expect(notice.loudAt).toBe(10 + REMIND_AFTER_MS);
  expect(notice.lines.at(-1)?.text).toBe("I still need your yes. It's been an hour.");
  expect(nextNoticeAt(reminded, 11 + REMIND_AFTER_MS, 0)).toBe(Number.POSITIVE_INFINITY);
});

test("news waits out the grace, so a chat he is looking at has time to say so", () => {
  const state = replay(at(1, bot("inbox")), card("inbox", "c", 1_000, approval({})));
  expect(see(state, 4_999, 4_000).bots).toEqual([]);
  expect(nextNoticeAt(state, 1_000, 4_000)).toBe(5_000);
  expect(see(state, 5_000, 4_000).bots).toHaveLength(1);
});

test("only a job he started shows as live work, after a minute, and not while it waits for him", () => {
  const job = [at(1, bot("school")), started("school", "t", 100)];
  expect(see(replay(...job), 100 + LIVE_AFTER_MS - 1).live).toBeNull();
  expect(nextNoticeAt(replay(...job), 100, 0)).toBe(100 + LIVE_AFTER_MS);
  expect(see(replay(...job), 100 + LIVE_AFTER_MS).live).toMatchObject({
    title: "school is working",
    chip: "school",
    path: "/b/school",
    startedAt: 100,
    lines: [],
    stops: [{ label: "Stop", botId: "school" }],
  });
  const routine = started("school", "t", 100, { type: "routine", routineId: "r" });
  expect(see(replay(at(1, bot("school")), routine)).live).toBeNull();
  expect(see(replay(...job, card("school", "c", 200, approval({})))).live).toBeNull();
  expect(see(replay(...job, at(200, { type: "turn.stopped", botId: "school", turnId: "t" }))).live).toBeNull();
});

test("several jobs share one live card with a Stop for each", () => {
  const live = see(
    replay(
      at(1, bot("school")),
      at(1, bot("errands", { name: "Errands" })),
      started("school", "t1", 100),
      started("errands", "t2", 200),
    ),
  ).live;
  expect(live).toMatchObject({
    title: "2 bots are working",
    text: "school and Errands",
    chip: "2 bots",
    path: "/",
    startedAt: 200,
    since: 100,
    stops: [
      { label: "Stop school", botId: "school" },
      { label: "Stop Errands", botId: "errands" },
    ],
  });
  expect(live?.lines.map((line) => line.split(":")[0])).toEqual(["school", "Errands"]);
});

test("a bot's own question about signing in stays readable, and an email about it doesn't", () => {
  const question: Card = {
    type: "question",
    prompt: "Which account should I sign in with?",
    options: [
      { key: "A", label: "School" },
      { key: "B", label: "Personal" },
    ],
  };
  expect(shown(question).text).toBe("Which account should I sign in with?");
  expect(shown(question).choices.map(({ label }) => label)).toEqual(["School", "Personal"]);
  expect(shown({ ...question, prompt: "Is 482913 the sign-in code?" }).text).toBe(PRIVATE_MESSAGE);
  expect(shown(email("The password is bluefish.")).text).toBe(PRIVATE_MESSAGE);
  expect(
    shown({
      type: "dynamic",
      title: "Sign in to Google Calendar (school) again",
      blocks: [{ type: "links", links: [{ label: "Reconnect", url: "/api/connections/reconnect/cal/school" }] }],
      submit: "Send",
      dismiss: "Not now",
    }).text,
  ).toBe("Sign in to Google Calendar (school) again");
});
