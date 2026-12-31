import { expect, test } from "bun:test";
import { phoneFor } from "@chitti/core/phone.logic";
import { botCanUsePlugin } from "@chitti/core/plugins.logic";
import type { AppState, ChittiEvent, EventBody } from "@chitti/core/protocol";
import { applyEvent, emptyState } from "@chitti/core/state.logic";
import { siteRule } from "@chitti/core/testRules";
import { decide } from "./commands.logic.ts";

let n = 0;
const id = () => `id-${++n}`;

test("new bots get the next unused color and refuse duplicate names", () => {
  const first = decide(emptyState(), { type: "bot.create", id: "money", job: "Track bills.", apps: ["gmail"] }, 10, id);
  expect(first).toEqual([
    {
      type: "bot.created",
      bot: {
        id: "money",
        color: "blue",
        blob: 0,
        job: "Track bills.",
        task: "",
        apps: ["gmail"],
        skills: [],
        createdAt: 10,
      },
    },
  ]);
  const created = first[0];
  if (created?.type !== "bot.created") throw new Error("expected bot.created");
  const state = {
    ...emptyState(),
    seq: 1,
    bots: { money: { bot: created.bot, items: [], turn: null, harness: null, sessions: {} } },
  };
  expect(() => decide(state, { type: "bot.create", id: "money", job: "", apps: [] }, 11, id)).toThrow(
    "There's already a bot named money.",
  );
  expect(decide(state, { type: "bot.create", id: "travel", job: "", apps: [] }, 12, id)[0]).toMatchObject({
    bot: { color: "teal", blob: 1 },
  });
});

test("a bot gets coding work only when he gives it, and then it asks before it starts", () => {
  const safe = { projects: null, mode: "auto", unasked: false };
  const plain = decide(emptyState(), { type: "bot.create", id: "money", job: "", apps: ["gmail"] }, 10, id)[0];
  if (plain?.type !== "bot.created") throw new Error("expected bot.created");
  expect(plain.bot.coding).toBeUndefined();
  expect(
    decide(emptyState(), { type: "bot.create", id: "cto", job: "", apps: ["plugin.t3"] }, 10, id)[0],
  ).toMatchObject({
    bot: { coding: safe },
  });

  const given = (bot: typeof plain.bot, patch: { apps: string[] }) =>
    decide(
      { ...emptyState(), seq: 1, bots: { money: { bot, items: [], turn: null, harness: null, sessions: {} } } },
      { type: "bot.update", botId: "money", patch },
      11,
      id,
    )[0];
  expect(given(plain.bot, { apps: ["plugin.t3"] })).toMatchObject({ patch: { apps: ["plugin.t3"], coding: safe } });
  const earlier = { ...plain.bot, apps: ["plugin.t3"] };
  expect(given(earlier, { apps: ["plugin.t3", "gmail"] })).toEqual({
    type: "bot.updated",
    botId: "money",
    patch: { apps: ["plugin.t3", "gmail"] },
  });
});

test("answering a question echoes the choice as his message; a second answer is refused", () => {
  const card = {
    kind: "card" as const,
    id: "c1",
    botId: "inbox",
    at: 1,
    answer: null,
    card: {
      type: "question" as const,
      prompt: "Which?",
      options: [
        { key: "A", label: "Medium" },
        { key: "B", label: "LinkedIn" },
      ],
    },
  };
  const state = {
    ...emptyState(),
    seq: 2,
    bots: {
      inbox: {
        bot: {
          id: "inbox",
          color: "orange" as const,
          blob: 2,
          job: "",
          task: "",
          apps: [],
          skills: [],
          createdAt: 0,
        },
        items: [],
        turn: null,
        harness: null,
        sessions: {},
      },
    },
  };
  const posted = applyEvent(state, { type: "item.added", seq: 3, at: 3, item: card });
  for (const answer of [{ type: "option", key: "C" }, { type: "approve" }, { type: "decline" }] as const)
    expect(() => decide(posted, { type: "card.answer", botId: "inbox", itemId: "c1", answer }, 4, id)).toThrow(
      "Choose an option",
    );
  const events = decide(
    posted,
    { type: "card.answer", botId: "inbox", itemId: "c1", answer: { type: "option", key: "B" } },
    5,
    () => "echo",
    "answer-1",
  );
  expect(events).toEqual([
    {
      type: "card.closed",
      botId: "inbox",
      itemId: "c1",
      close: {
        status: "answered",
        why: "answer",
        by: "you",
        via: "web",
        answer: { type: "option", key: "B" },
        commandId: "answer-1",
      },
    },
    {
      type: "queue.changed",
      botId: "inbox",
      queue: [
        {
          text: 'On your question "Which?", Kausthubh picked B: LinkedIn.',
          itemId: null,
          images: [],
          answerId: "card:c1",
        },
      ],
    },
    {
      type: "item.added",
      item: {
        kind: "user",
        id: "echo",
        botId: "inbox",
        at: 5,
        privateToChat: true,
        notHisWords: true,
        text: "B. LinkedIn",
      },
    },
  ]);
  const answered = events.reduce((s, e) => applyEvent(s, { ...e, seq: s.seq + 1, at: 5 }), posted);
  expect(() =>
    decide(
      answered,
      { type: "card.answer", botId: "inbox", itemId: "c1", answer: { type: "option", key: "A" } },
      6,
      id,
    ),
  ).toThrow("That card was already answered.");
});

test("browser take-over holds just that bot's browser and leaves the desktop free", () => {
  const state = emptyState();
  const created = decide(state, { type: "bot.create", id: "school", job: "", apps: [] }, 1, id)[0];
  if (created?.type !== "bot.created") throw new Error("expected bot");
  state.bots.school = { bot: created.bot, items: [], turn: null, harness: null, sessions: {} };
  expect(decide(state, { type: "screen.take", botId: "school", itemId: null, screen: "tab" }, 2, id)).toEqual([
    { type: "lease.changed", resource: "browser:school", holder: "you", epoch: 1 },
    { type: "takeover.started", resource: "browser:school", epoch: 1, botIds: ["school"], cards: [] },
  ]);
  state.leases["browser:school"] = { holder: "you", since: 2, epoch: 1 };
  expect(decide(state, { type: "screen.give", botId: "school", heldMs: 1000, cancel: false }, 3, id)).toEqual([
    { type: "lease.changed", resource: "browser:school", holder: null, epoch: 1 },
  ]);
  expect(() => decide(state, { type: "screen.take", botId: "school", itemId: null, screen: "tab" }, 3, id)).toThrow();
});

test("removing a stray phone takes it out of the devices, so phone requests go to the real one again", () => {
  const phone = (id: string, name: string, at: number): ChittiEvent => ({
    type: "device.registered",
    device: { id, name, platform: "android", pushToken: null, plugins: ["sms"], at },
    seq: at,
    at,
  });
  let state = [phone("android-real-phone", "Pixel 9", 1), phone("android-emulator-1", "sdk_gphone64", 2)].reduce(
    applyEvent,
    emptyState(),
  );
  expect(phoneFor(state, "sms")?.name).toBe("sdk_gphone64");

  const events = decide(state, { type: "device.remove", deviceId: "android-emulator-1" }, 3, id);
  expect(events).toEqual([{ type: "device.removed", deviceId: "android-emulator-1", reason: "removed" }]);
  state = applyEvent(state, { ...events[0]!, seq: 3, at: 3 } as ChittiEvent);
  expect(Object.keys(state.devices)).toEqual(["android-real-phone"]);
  expect(phoneFor(state, "sms")?.name).toBe("Pixel 9");
  expect(() => decide(state, { type: "device.remove", deviceId: "android-emulator-1" }, 4, id)).toThrow(
    "That device is gone.",
  );
});

test("a phone that leaves its push token out keeps the one the Mac has, and an empty one clears it", () => {
  const phone = { id: "android-real-phone", name: "Pixel 9", platform: "android" as const, plugins: ["sms" as const] };
  const registered: ChittiEvent = {
    type: "device.registered",
    device: { ...phone, pushToken: "t1", at: 1 },
    seq: 1,
    at: 1,
  };
  const state = applyEvent(emptyState(), registered);

  expect(decide(state, { type: "device.register", device: phone }, 2, id)).toEqual([]);
  expect(decide(state, { type: "device.register", device: { ...phone, plugins: ["sms", "apps"] } }, 2, id)).toEqual([
    { type: "device.registered", device: { ...phone, plugins: ["sms", "apps"], pushToken: "t1", at: 2 } },
  ]);
  expect(decide(state, { type: "device.register", device: { ...phone, pushToken: null } }, 2, id)).toEqual([
    { type: "device.registered", device: { ...phone, pushToken: null, at: 2 } },
  ]);
  expect(decide(emptyState(), { type: "device.register", device: phone }, 2, id)).toEqual([
    { type: "device.registered", device: { ...phone, pushToken: null, at: 2 } },
  ]);
});

test("Not now closes a reconnect card", () => {
  const state = {
    ...emptyState(),
    seq: 2,
    bots: {
      inbox: {
        bot: {
          id: "inbox",
          color: "orange" as const,
          blob: 2,
          job: "",
          task: "",
          apps: [],
          skills: [],
          createdAt: 0,
        },
        items: [],
        turn: null,
        harness: null,
        sessions: {},
      },
    },
  };
  const posted = applyEvent(state, {
    type: "item.added",
    seq: 3,
    at: 3,
    item: {
      kind: "card",
      id: "c1",
      botId: "inbox",
      at: 3,
      answer: null,
      waiter: { kind: "none" },
      card: {
        type: "dynamic",
        title: "Sign in to Gmail (school) again",
        blocks: [
          { type: "text", text: "Gmail stopped accepting the sign-in on Dec 7." },
          { type: "links", links: [{ label: "Reconnect", url: "/api/connections/reconnect/gmail/school" }] },
        ],
        submit: "Send",
        dismiss: "Not now",
      },
    },
  });
  const events = decide(
    posted,
    { type: "card.answer", botId: "inbox", itemId: "c1", answer: { type: "dismissed" } },
    5,
    () => "echo",
    "dismiss-1",
  );
  expect(events[0]).toEqual({
    type: "card.closed",
    botId: "inbox",
    itemId: "c1",
    close: {
      status: "answered",
      why: "answer",
      by: "you",
      via: "web",
      answer: { type: "dismissed" },
      commandId: "dismiss-1",
    },
  });
});

test("a delayed Give back cannot release the next takeover even at the same time and lease epoch", () => {
  let state = emptyState();
  const take = { type: "screen.take", botId: null, itemId: null, screen: "desktop" } as const;
  const apply = (command: Parameters<typeof decide>[1]) => {
    for (const event of decide(state, command, 42, id))
      state = applyEvent(state, { ...event, seq: state.seq + 1, at: 42 });
  };
  apply(take);
  const first = Object.values(state.takeOvers)[0]!;
  const give = { type: "screen.give", heldMs: 0, cancel: false, takeoverSeq: first.seq } as const;
  apply(give);
  apply(take);
  const next = Object.values(state.takeOvers)[0]!;
  expect(next.epoch).toBe(first.epoch);
  expect(() => apply(give)).toThrow("That screen handoff has ended.");
  expect(Object.values(state.takeOvers)).toEqual([next]);
  apply({ ...give, takeoverSeq: next.seq });
  expect(state.takeOvers).toEqual({});
});

test("selected quotes must be visible words in this bot's original message", () => {
  const created = decide(emptyState(), { type: "bot.create", id: "inbox", job: "", apps: [] }, 0, id);
  const state = created.reduce((s, event) => applyEvent(s, { ...event, seq: s.seq + 1, at: 0 }), emptyState());
  const sent = applyEvent(state, {
    type: "item.added",
    at: 1,
    seq: state.seq + 1,
    item: {
      kind: "bot",
      id: "m1",
      botId: "inbox",
      text: "## Tomorrow\nThe **first train** stops at [Central](https://trains.example/hidden).\n\n- Platform 3\n- Track 4",
      harness: null,
      privateToChat: true,
      at: 1,
    },
  });
  const request = {
    type: "chat.send" as const,
    botId: "inbox",
    text: "Which time?",
    replyTo: "m1",
    quoteText: "first train stops at Central.\nPlatform 3",
  };
  expect(decide(sent, request, 2, id)[0]).toMatchObject({
    type: "item.added",
    item: {
      text: "Which time?",
      privateToChat: true,
      replyTo: { id: "m1", from: "inbox", text: "first train stops at Central. Platform 3" },
    },
  });
  for (const quoteText of [" ", "hidden", "first train stops at West", "Platform 3 Track 44"]) {
    expect(() => decide(sent, { ...request, quoteText }, 2, id)).toThrow("original message");
  }
  expect(() => decide(sent, { ...request, replyTo: undefined }, 2, id)).toThrow("original message");
  expect(() => decide(sent, { ...request, replyTo: "gone" }, 2, id)).toThrow("gone");
  expect(decide(sent, { ...request, quoteText: undefined }, 2, id)[0]).toMatchObject({
    item: { replyTo: { id: "m1", text: "Tomorrow …" } },
  });
});

test("a skill change only edits the named skill on the reviewed bot", () => {
  const create = decide(
    emptyState(),
    { type: "bot.create", id: "meals", job: "", apps: [], skills: ["retained", "new"] },
    5,
    id,
  )[0];
  if (create?.type !== "bot.created") throw new Error("expected a bot");
  const state = applyEvent(emptyState(), { ...create, seq: 1, at: 5 } as ChittiEvent);
  const add = {
    type: "bot.update" as const,
    botId: "meals",
    skillGuard: { name: "notes", createdAt: 5, revision: "seen" },
    patch: { skills: ["retained", "notes", "removed"] },
  };
  const event = (skills: string[]) => [{ type: "bot.updated" as const, botId: "meals", patch: { skills } }];
  expect(decide(state, add, 8, id)).toEqual(event(["retained", "new", "notes"]));
  expect(
    decide(state, { ...add, skillGuard: { name: "retained", createdAt: 5 }, patch: { skills: [] } }, 8, id),
  ).toEqual(event(["new"]));
  expect(() => decide(state, { ...add, skillGuard: { ...add.skillGuard, createdAt: 2 } }, 8, id)).toThrow("Reopen");
  expect(() => decide(state, { ...add, patch: { ...add.patch, apps: ["calendar"] } }, 8, id)).toThrow("Reopen");
  expect(() => decide(state, { ...add, skillGuard: { name: "notes", createdAt: 5 } }, 8, id)).toThrow("Review");
});

test("two chats may rename different skills and cannot silently overwrite another title", () => {
  const create = decide(
    emptyState(),
    { type: "bot.create", id: "meals", job: "", apps: [], skills: ["会議", "notes"] },
    1,
    id,
  )[0]!;
  const start = applyEvent(emptyState(), { ...create, seq: 1, at: 1 } as ChittiEvent);
  const rename = {
    type: "skill.rename" as const,
    botId: "meals",
    name: "会議",
    createdAt: 1,
    expected: null,
    title: "పాఠాలు",
  };
  const one = decide(start, rename, 2, id)[0]!;
  const updated = applyEvent(start, { ...one, seq: 2, at: 2 } as ChittiEvent);
  const two = decide(updated, { ...rename, name: "notes", title: "Class notes" }, 3, id)[0]!;
  const both = applyEvent(updated, { ...two, seq: 3, at: 3 } as ChittiEvent);
  expect(both.bots.meals?.bot.skillTitles).toEqual([
    { name: "会議", title: "పాఠాలు" },
    { name: "notes", title: "Class notes" },
  ]);
  expect(both.bots.meals?.bot.skills).toEqual(["会議", "notes"]);
  expect(() => decide(both, { ...rename, title: "Lost change" }, 4, id)).toThrow("renamed elsewhere");
  expect(() => decide(both, { ...rename, createdAt: 0 }, 4, id)).toThrow("Reopen");
  expect(() => decide(both, { ...rename, name: "missing" }, 4, id)).toThrow("Reopen");
  expect(decide(both, { ...rename, expected: "పాఠాలు", title: null }, 4, id)[0]).toMatchObject({
    patch: { skillTitles: [{ name: "notes", title: "Class notes" }] },
  });
  const removed = applyEvent(both, { type: "bot.updated", botId: "meals", seq: 4, at: 4, patch: { skills: ["会議"] } });
  expect(removed.bots.meals?.bot.skillTitles).toEqual([{ name: "会議", title: "పాఠాలు" }]);
});

test("a new bot starts with its look and first request, and refuses senders that changed since he picked them", () => {
  let state = emptyState();
  function run(command: Parameters<typeof decide>[1]) {
    let seq = state.seq;
    const events = decide(state, command, 100, id);
    for (const event of events) state = applyEvent(state, { ...event, at: 100, seq: ++seq } as ChittiEvent);
    return events;
  }
  const created = run({
    type: "bot.create",
    id: "trip",
    name: "Trip",
    color: "teal",
    blob: 2,
    job: "",
    apps: ["gmail/travel"],
    firstRequest: "Check prices",
  });
  expect(created.map((e) => e.type)).toEqual(["bot.created", "item.added", "queue.changed"]);
  const trip = state.bots.trip!;
  expect(trip.bot).toMatchObject({ name: "Trip", color: "teal", blob: 2 });
  expect(trip.items).toHaveLength(1);
  expect(trip.queue).toHaveLength(1);
  expect(() =>
    run({
      type: "bot.create",
      id: "reports",
      apps: [],
      job: "",
      handoffFrom: ["trip"],
      peerGuard: [{ id: "trip", seq: 999 }],
    }),
  ).toThrow("Review the senders");
});

test("Always allow saves a grant for that bot, site and kind of action, and never for a payment", () => {
  const approval = (action: "submit" | "pay", site?: string) => ({
    kind: "card" as const,
    id: "save",
    botId: "jobs",
    at: 1,
    answer: null,
    card: {
      type: "approval" as const,
      action,
      origin: { type: "chat" as const },
      title: "Submit your application to Acme?",
      rows: [["Role", "Designer"]] as [string, string][],
      ...(site ? { site } : {}),
      confirm: "Allow once",
      decline: "Deny",
    },
  });
  const posted = (card = approval("submit", "https://jobs.lever.co")) =>
    applyEvent(
      {
        ...emptyState(),
        seq: 2,
        bots: {
          jobs: {
            bot: {
              id: "jobs",
              color: "orange" as const,
              blob: 2,
              job: "",
              task: "",
              apps: [],
              skills: [],
              createdAt: 0,
            },
            items: [],
            turn: null,
            harness: null,
            sessions: {},
          },
        },
      },
      { type: "item.added", seq: 3, at: 3, item: card },
    );
  const always = { type: "approve" as const, always: true as const };
  const answer = (state: ReturnType<typeof posted>, via?: "notification" | "call") =>
    decide(
      state,
      { type: "card.answer", botId: "jobs", itemId: "save", answer: always, ...(via ? { via } : {}) },
      4,
      () => "8f0c3a52-7a43-4d0e-9a51-3f7e3c0e9b10",
    );

  const events = answer(posted());
  expect(events.find((event) => event.type === "card.closed")).toMatchObject({
    itemId: "save",
    close: { status: "answered", by: "you", answer: always },
  });
  expect(events.filter((event) => event.type === "rule.saved")).toEqual([
    {
      type: "rule.saved",
      rule: {
        id: "8f0c3a52-7a43-4d0e-9a51-3f7e3c0e9b10",
        says: "does",
        botId: "jobs",
        kinds: ["submit"],
        where: { type: "site", site: "https://jobs.lever.co" },
        savedAt: 4,
      },
    },
  ]);
  const plain = decide(
    posted(),
    { type: "card.answer", botId: "jobs", itemId: "save", answer: { type: "approve" } },
    4,
    id,
  );
  expect(plain.some((event) => event.type === "rule.saved")).toBe(false);

  const refused = "Always allow doesn't cover this approval.";
  expect(() => answer(posted(approval("pay", "https://shop.example")))).toThrow(refused);
  expect(() => answer(posted(approval("submit")))).toThrow(refused);
  expect(() => answer(posted(), "notification")).toThrow("Open the chat to always allow this.");
  expect(() => answer(posted(), "call")).toThrow("Open the chat to always allow this.");
});

test("allowing a script access card adds the grant to that bot, and only an answer in the chat can allow it", () => {
  const posted = (scripts?: { internet?: true; folders?: string[] }) =>
    applyEvent(
      {
        ...emptyState(),
        seq: 2,
        bots: {
          jobs: {
            bot: {
              id: "jobs",
              color: "orange" as const,
              blob: 2,
              job: "",
              task: "",
              apps: [],
              skills: [],
              createdAt: 0,
              screenAccess: { browser: true, mac: true, downloads: "ask" as const, ...(scripts ? { scripts } : {}) },
            },
            items: [],
            turn: null,
            harness: null,
            sessions: {},
          },
        },
      },
      {
        type: "item.added",
        seq: 3,
        at: 3,
        item: {
          kind: "card",
          id: "grant",
          botId: "jobs",
          at: 3,
          answer: null,
          card: {
            type: "approval",
            action: "other",
            title: "Let jobs's scripts write in ~/dev/career-ops?",
            rows: [["Folder", "~/dev/career-ops"]],
            reviewInChat: true,
            scriptAccess: { folder: "/Users/k/dev/career-ops" },
            confirm: "Allow",
            decline: "Not now",
          },
        },
      },
    );
  const answer = (
    state: ReturnType<typeof posted>,
    answer: { type: "approve"; always?: true } | { type: "decline" },
    via?: "notification" | "call",
  ) => decide(state, { type: "card.answer", botId: "jobs", itemId: "grant", answer, ...(via ? { via } : {}) }, 4, id);

  expect(answer(posted(), { type: "approve" }).filter((event) => event.type === "bot.updated")).toEqual([
    {
      type: "bot.updated",
      botId: "jobs",
      patch: {
        screenAccess: { browser: true, mac: true, downloads: "ask", scripts: { folders: ["/Users/k/dev/career-ops"] } },
      },
    },
  ]);
  expect(
    answer(posted({ internet: true, folders: ["/Users/k/dev/notes"] }), { type: "approve" }).find(
      (event) => event.type === "bot.updated",
    ),
  ).toEqual({
    type: "bot.updated",
    botId: "jobs",
    patch: {
      screenAccess: {
        browser: true,
        mac: true,
        downloads: "ask",
        scripts: { internet: true, folders: ["/Users/k/dev/notes", "/Users/k/dev/career-ops"] },
      },
    },
  });
  const declined = answer(posted(), { type: "decline" });
  expect(declined.some((event) => event.type === "bot.updated")).toBe(false);
  expect(declined.find((event) => event.type === "card.closed")).toMatchObject({
    close: { status: "answered", answer: { type: "decline" } },
  });
  expect(() => answer(posted(), { type: "approve" }, "notification")).toThrow("Open the chat to allow this.");
  expect(() => answer(posted(), { type: "approve" }, "call")).toThrow("Open the chat to allow this.");
  expect(answer(posted(), { type: "decline" }, "notification").some((event) => event.type === "bot.updated")).toBe(
    false,
  );
  expect(() => answer(posted(), { type: "approve", always: true })).toThrow(
    "Always allow doesn't cover this approval.",
  );
});

test("removing a rule names that rule, and a removed rule can't be removed twice", () => {
  const created = decide(emptyState(), { type: "bot.create", id: "jobs", job: "", apps: [] }, 10, id)[0];
  if (created?.type !== "bot.created") throw new Error("expected bot.created");
  const rule = siteRule("leave", "jobs", "https://jobs.lever.co", "submit");
  const saved = [created, { type: "rule.saved" as const, rule }].reduce(
    (s, body, i) => applyEvent(s, { ...body, seq: i + 1, at: i + 1 } as ChittiEvent),
    emptyState(),
  );
  const removed = decide(saved, { type: "rule.remove", ruleId: "leave" }, 12, id);
  expect(removed).toEqual([{ type: "rule.removed", ruleId: "leave" }]);
  const after = applyEvent(saved, { ...removed[0]!, seq: 3, at: 12 } as ChittiEvent);
  expect(after.rules).toEqual({});
  expect(() => decide(after, { type: "rule.remove", ruleId: "leave" }, 13, id)).toThrow("That rule is gone.");
});

test("undo on the grey line takes a tightened rule back, once, and not after the rule changed again", () => {
  const loose = siteRule("leave", "jobs", "https://jobs.lever.co", "submit");
  const strict = { ...loose, says: "asks" as const, savedAt: 3 };
  const line = {
    kind: "note" as const,
    id: "line",
    botId: "jobs",
    at: 3,
    text: "jobs asks before submitting forms on jobs.lever.co",
    rule: { id: "leave", undo: [loose] },
  };
  const play = (state: AppState, bodies: EventBody[]) =>
    bodies.reduce((s, body) => applyEvent(s, { ...body, seq: s.seq + 1, at: 3 } as ChittiEvent), state);
  const state = play(emptyState(), [
    ...decide(emptyState(), { type: "bot.create", id: "jobs", job: "", apps: [] }, 1, id),
    { type: "rule.saved", rule: strict },
    { type: "item.added", item: line },
  ]);
  const undo = { type: "rule.undo", botId: "jobs", itemId: "line" } as const;
  const undone = play(state, decide(state, undo, 4, id));
  expect(Object.values(undone.rules)).toEqual([loose]);
  expect(() => decide(undone, undo, 5, id)).toThrow("That rule changed since then.");
});

test("a message keeps the app's id for it, and a notification reply gets its own", () => {
  const bot = { id: "money", color: "blue" as const, blob: 0, job: "", task: "", apps: [], skills: [], createdAt: 1 };
  const state = {
    ...emptyState(),
    bots: { money: { bot, items: [], turn: null, harness: null, sessions: {} } },
  };
  const sent = (commandId: string) => {
    const [added] = decide(state, { type: "chat.send", botId: "money", text: "Hi" }, 5, () => "fresh-id", commandId);
    return added?.type === "item.added" ? added.item.id : null;
  };
  expect(sent("1c7db82e-bb46-4c91-b404-960e76866fb3")).toBe("1c7db82e-bb46-4c91-b404-960e76866fb3");
  expect(sent("notif-1c7db82e-bb46-4c91-b404-960e76866fb3")).toBe("fresh-id");
});

test("giving a bot a plugin that was off turns it on for that bot alone", () => {
  let state = emptyState();
  const run = (command: Parameters<typeof decide>[1]) => {
    const events = decide(state, command, 10, id);
    for (const body of events) state = applyEvent(state, { ...body, seq: state.seq + 1, at: 10 } as ChittiEvent);
    return events;
  };
  for (const name of ["code", "old", "other"]) run({ type: "bot.create", id: name, job: "", apps: [] });
  run({ type: "bot.update", botId: "old", patch: { apps: ["gmail/school", "plugin.t3"] } });
  const uses = () =>
    Object.values(state.bots)
      .filter(({ bot }) => botCanUsePlugin(state, bot, "t3"))
      .map(({ bot }) => bot.id);
  expect(uses()).toEqual([]);
  run({ type: "plugin.give", plugin: "t3", botId: "code" });
  expect(uses()).toEqual(["code"]);
  expect(state.bots.old!.bot.apps).toEqual(["gmail/school"]);
  expect(state.bots.code!.bot.coding).toEqual({ projects: null, mode: "auto", unasked: false });
  expect(run({ type: "plugin.give", plugin: "t3", botId: "code" })).toEqual([]);
  run({ type: "plugin.give", plugin: "t3", botId: "other" });
  expect(uses()).toEqual(["code", "other"]);
  run({ type: "plugin.give", plugin: "cto", botId: "code" });
  expect(() => run({ type: "plugin.give", plugin: "cto", botId: "other" })).toThrow(
    "code already takes coding requests",
  );
});
