import { expect, test } from "bun:test";
import { phoneFor } from "@chitti/core/phone.logic";
import type { ChittiEvent } from "@chitti/core/protocol";
import { applyEvent, emptyState } from "@chitti/core/state.logic";
import { decide } from "./commands.logic.ts";

let n = 0;
const id = () => `id-${++n}`;

test("new bots get the next unused color and refuse duplicate names", () => {
  const first = decide(
    emptyState(),
    { type: "bot.create", id: "money", about: "Track bills.", apps: ["gmail"] },
    10,
    id,
  );
  expect(first).toEqual([
    {
      type: "bot.created",
      bot: {
        id: "money",
        color: "blue",
        blob: 0,
        about: "Track bills.",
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
  expect(() => decide(state, { type: "bot.create", id: "money", about: "", apps: [] }, 11, id)).toThrow(
    "There's already a bot named money.",
  );
  expect(decide(state, { type: "bot.create", id: "travel", about: "", apps: [] }, 12, id)[0]).toMatchObject({
    bot: { color: "teal", blob: 1 },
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
          about: "",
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
      item: { kind: "user", id: "echo", botId: "inbox", at: 5, privateToChat: true, text: "B. LinkedIn" },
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

test("importing facts keeps their source and date, skips repeats, and refuses an unknown bot", () => {
  const school = decide(
    emptyState(),
    { type: "bot.create", id: "school", about: "", apps: [], template: "school" },
    5,
    id,
  )[0];
  if (school?.type !== "bot.created") throw new Error("expected bot.created");
  expect(school.bot.template).toBe("school");
  const state = {
    ...emptyState(),
    seq: 1,
    bots: { school: { bot: school.bot, items: [], turn: null, harness: null, sessions: {} } },
    facts: {
      old: {
        id: "old",
        scope: "school",
        text: "CSC 316 workshops are due at 11:55 PM.",
        source: "x",
        at: 1,
        pinned: false,
      },
    },
  };
  const fact = (text: string, at = Date.UTC(2026, 9, 22)) => ({
    scope: "school",
    text,
    source: "Codex school memory: workflows.md",
    at,
    pinned: false,
  });
  const events = decide(
    state,
    {
      type: "fact.import",
      facts: [
        fact("CSC 316 workshops are due at 11:55 PM"),
        fact("CSC 230 exercises are due at 11:59 PM."),
        fact("CSC 230 exercises are due at 11:59 PM."),
      ],
    },
    9,
    id,
  );
  expect(events).toEqual([
    {
      type: "fact.added",
      fact: { ...fact("CSC 230 exercises are due at 11:59 PM."), id: expect.any(String) },
    },
  ]);
  expect(() => decide(state, { type: "fact.import", facts: [{ ...fact("Anything"), scope: "study" }] }, 9, id)).toThrow(
    "There's no bot named study.",
  );
});

test("browser take-over holds just that bot's browser and leaves the desktop free", () => {
  const state = emptyState();
  const created = decide(state, { type: "bot.create", id: "school", about: "", apps: [] }, 1, id)[0];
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
          about: "",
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
