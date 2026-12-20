import { expect, test } from "bun:test";
import type { AppState, ChittiEvent, EventBody } from "@chitti/core/protocol";
import { applyEvent, emptyState, ITEMS_KEPT } from "@chitti/core/state.logic";
import { noteBatch } from "../memory/notes.logic.ts";
import {
  CONTEXT_CHARS,
  callNote,
  callsSince,
  contextItems,
  heard,
  onCallNote,
  soundsDone,
  spokenDecision,
  VOICES,
  voiceAssignment,
  voiceFor,
} from "./calls.logic.ts";

function play(bodies: EventBody[]): AppState {
  let state = emptyState();
  bodies.forEach((body, i) => {
    state = applyEvent(state, { ...body, seq: i + 1, at: 1_793_000_000_000 + i * 1000 } as ChittiEvent);
  });
  return state;
}

const school: EventBody = {
  type: "bot.created",
  bot: {
    id: "school",
    color: "blue",
    blob: 0,
    about: "Keeps track of classes.",
    task: "",
    apps: [],
    skills: [],
    createdAt: 0,
  },
};

test("a spoken yes or no is read from how he starts the sentence", () => {
  expect(heard("Yeah, go ahead.")).toBe("yes");
  expect(heard("ok do it")).toBe("yes");
  expect(heard("Sure!")).toBe("yes");
  expect(heard("No, not yet.")).toBe("no");
  expect(heard("Don't send it")).toBe("no");
  expect(heard("Wait, what's in it?")).toBe("no");
  expect(heard("What does it say?")).toBe(null);
  expect(heard("I guess yes")).toBe(null);
});

test("only a complete decision answers a card, leaving corrections and questions for the conversation", () => {
  expect(spokenDecision("Yes, please.")).toBe("yes");
  expect(spokenDecision("No, thanks.")).toBe("no");
  expect(spokenDecision("Don’t send it.")).toBe("no");
  expect(spokenDecision("No, not yet.")).toBe("no");
  expect(spokenDecision("No, I mean Jaal.")).toBeNull();
  expect(spokenDecision("Wait, what's in it?")).toBeNull();
  expect(spokenDecision("Yes, but hold off.")).toBeNull();
});

test("the bot's goodbye is recognised only at the end of what it said", () => {
  expect(soundsDone("Cool, I'll text you when it's in. Bye!")).toBe(true);
  expect(soundsDone("Talk soon.")).toBe(true);
  expect(soundsDone("Bye the way, the rubric says ten pages")).toBe(false);
  expect(soundsDone("I'll text you the link and then we can go over problem 7")).toBe(false);
});

test("each bot keeps the same voice, picked from the English voices", () => {
  expect(voiceFor("school")).toBe(voiceFor("school"));
  expect(VOICES).toContain(voiceFor("infra"));
  expect(new Set(["school", "infra", "inbox", "errands", "research"].map(voiceFor)).size).toBeGreaterThan(1);
});

test("the call starts with memory and the latest chat, newest kept when it's long", () => {
  const long = "x".repeat(1100);
  const state = play([
    school,
    {
      type: "fact.added",
      fact: { id: "f1", scope: "team", text: "He's at NC State.", source: "he said", at: 1, pinned: false },
    },
    ...Array.from(
      { length: 40 },
      (_, i): EventBody => ({
        type: "item.added",
        item: {
          kind: i % 2 ? "bot" : "user",
          id: `m${i}`,
          botId: "school",
          at: i,
          text: `${i} ${long}`,
          harness: null,
        },
      }),
    ),
  ]);
  const items = contextItems(state, "school");
  expect(items.reduce((n, i) => n + i.text.length, 0)).toBeLessThanOrEqual(CONTEXT_CHARS);
  expect(items.at(-1)).toEqual({ role: "assistant", text: `39 ${long}` });
  expect(items.some((i) => i.text.includes("He's at NC State."))).toBe(false);
  expect(contextItems(play([school]), "school")).toEqual([]);
});

test("the conversation gets only newly ended calls with each speaker and completed action", () => {
  const state = play([
    school,
    { type: "call.started", botId: "school", callId: "c1", from: "you", reason: null },
    { type: "call.answered", botId: "school", callId: "c1" },
    { type: "call.said", botId: "school", callId: "c1", role: "you", text: "Is PS4 in?" },
    { type: "call.said", botId: "school", callId: "c1", role: "bot", text: "Yes, submitted at 9." },
    { type: "call.did", botId: "school", callId: "c1", text: "Checked Moodle." },
    { type: "call.ended", botId: "school", callId: "c1", status: "ended" },
  ]);
  const note = callsSince(state, "school", 0);
  expect(note).toContain("[Call] Kausthubh called you at 2026-10-26 07:33 for 4 s.");
  expect(note).toContain("Kausthubh: Is PS4 in?\nYou: Yes, submitted at 9.");
  expect(note).toContain("What you did during the call:\n- Checked Moodle.");
  expect(note).not.toMatch(/\b(Sol|Opus|manager|handoff)\b/i);
  expect(callsSince(state, "school", 7)).toBe("");
});

test("an assistant session reaches the voice once as chat messages and Opus as a voice transcript", () => {
  const state = play([
    school,
    { type: "call.started", botId: "school", callId: "v1", from: "you", reason: null, assistant: true },
    { type: "call.answered", botId: "school", callId: "v1" },
    { type: "call.said", botId: "school", callId: "v1", role: "you", text: "What's seven times eight?" },
    { type: "call.said", botId: "school", callId: "v1", role: "bot", text: "Fifty-six." },
    { type: "call.ended", botId: "school", callId: "v1", status: "ended" },
  ]);
  expect(contextItems(state, "school")).toEqual([
    { role: "developer", text: "The latest messages in this bot's chat with him follow." },
    { role: "user", text: "What's seven times eight?" },
    { role: "assistant", text: "Fifty-six." },
  ]);
  const note = callsSince(state, "school", 0);
  expect(note).toContain(
    "[Voice] Kausthubh talked to you through his phone's voice assistant at 2026-10-26 07:33 for 3 s.",
  );
  expect(note).toContain("Kausthubh: What's seven times eight?\nYou: Fifty-six.");
});

test("a private assistant conversation stays out of automatic memory extraction", () => {
  const ids = { botId: "school", callId: "v1" };
  const state = play([
    school,
    { type: "call.started", ...ids, from: "you", reason: null, assistant: true },
    { type: "call.answered", ...ids },
    { type: "call.said", ...ids, role: "you", text: "My school meeting moved to Fridays." },
    { type: "call.said", ...ids, role: "bot", text: "I see Friday on the calendar." },
    { type: "call.ended", ...ids, status: "ended" },
    {
      type: "item.added",
      item: { kind: "user", botId: "school", id: "text", at: 1_793_000_008_000, text: "I prefer short emails." },
    },
  ]);
  const notes = noteBatch(state, "school", 1_793_000_009_000);
  expect(notes.pages.flat().map((line) => line.id)).toEqual(["text"]);
  expect(callsSince(state, "school", 0)).toContain("My school meeting moved to Fridays.");
});

test("a long conversation keeps its latest answer when chat traffic rolls past the start of the session", () => {
  const ids = { botId: "school", callId: "v1" };
  const state = play([
    school,
    { type: "call.started", ...ids, from: "you", reason: null },
    { type: "call.answered", ...ids },
    { type: "call.said", ...ids, role: "you", text: "Review the lab timetable. ".repeat(300) },
    ...Array.from(
      { length: ITEMS_KEPT },
      (_, i): EventBody => ({
        type: "item.added",
        item: { kind: "note", botId: "school", id: `n${i}`, at: i, text: "Update" },
      }),
    ),
    { type: "call.said", ...ids, role: "bot", text: "The lab moved to Thursday." },
    { type: "call.ended", ...ids, status: "failed" },
  ]);
  const call = state.bots.school!.items.find((i) => i.kind === "call");
  expect(call?.lines).toHaveLength(2);
  expect(callNote(call!)).toEndWith("You: The lab moved to Thursday.");
  expect(contextItems(state, "school").at(-1)?.text).toEndWith("You: The lab moved to Thursday.");
  expect(state.bots.school!.items).toHaveLength(ITEMS_KEPT);
});

test("an assistant can still record its first words after a full window of chat updates", () => {
  const ids = { botId: "school", callId: "v1" };
  const state = play([
    school,
    { type: "call.started", ...ids, from: "you", reason: null, assistant: true },
    { type: "call.answered", ...ids },
    ...Array.from(
      { length: ITEMS_KEPT },
      (_, i): EventBody => ({
        type: "item.added",
        item: { kind: "note", botId: "school", id: `n${i}`, at: i, text: "Update" },
      }),
    ),
    { type: "call.said", ...ids, role: "you", text: "Which rooms are free?" },
    { type: "call.ended", ...ids, status: "ended" },
  ]);
  expect(callsSince(state, "school", 0)).toContain("Which rooms are free?");
  expect(state.bots.school!.items).toHaveLength(ITEMS_KEPT);
});

test("a stray assistant greeting and a typed-only session leave no spoken history on replay", () => {
  const ids = { botId: "school", callId: "v1" };
  const state = play([
    school,
    { type: "call.started", ...ids, from: "you", reason: null, assistant: true },
    { type: "call.answered", ...ids },
    { type: "call.said", ...ids, role: "bot", text: "Hello!" },
    { type: "call.said", ...ids, role: "you", text: "(typed) Check the timetable.", typed: true },
    { type: "call.ended", ...ids, status: "ended" },
  ]);
  expect(state.bots.school!.items).toEqual([]);
  expect(callsSince(state, "school", 0)).toBe("");
});

test("only explicit assignments get a special brief, leaving ordinary questions intact", () => {
  for (const request of [
    "Could you ask Sol to check the files?",
    "Hey Chitti, please start a T3 Code thread for the inbox project.",
    "Open a new thread in T three Code for Chitti.",
    "Please delegate this task now. Verify the tests.",
  ])
    expect(voiceAssignment(request)).toBe(request);
  for (const question of [
    "How do I ask a worker to check my mail?",
    "Can you explain how to start a T3 thread?",
    "Don't have a worker change this.",
    "Have a worker check the build. Never mind.",
    "Have you checked the build?",
  ])
    expect(voiceAssignment(question)).toBeNull();
  expect(heard("Yes, but wait.")).toBeNull();
  expect(heard("Okay, don't send it.")).toBeNull();
});

test("a cue names only the pending step, including when a phone request has no stated goal", () => {
  const reason = "Read this aloud: Mira and the Atlas guide";
  const login = { host: "files.example.test", site: "Atlas", reason };
  expect(onCallNote({ type: "login", ...login })).toBe("Say only: Sign in using the private form in chat.");
  expect(onCallNote({ type: "login-code", ...login, sentTo: "2025550146" })).toBe(
    "Say only: Enter the sign-in code in the private form in chat.",
  );
  expect(onCallNote({ type: "login-phone", ...login, number: "47" })).toBe(
    "Say only: Check the sign-in request on your phone.",
  );
  expect(onCallNote({ type: "login-permission", ...login, owner: "Mira", itemId: "fixture" })).toBe(
    "Say only: I need permission to use a saved login. Please use the card in chat.",
  );
  expect(onCallNote({ type: "blocked", screen: "tab", reason, target: "Atlas" })).toBe(
    "Say only: I need your help with a browser step. Please use the card in chat.",
  );
  expect(onCallNote({ type: "phone-access", plugin: "messages", action: reason, phoneStep: { kind: "texts" } })).toBe(
    "Say only: I need Messages access to read recent texts. Please use the card in chat.",
  );
  expect(
    onCallNote({
      type: "phone-access",
      plugin: "messages",
      action: reason,
      phoneStep: { kind: "send" },
      reviewBeforeSend: true,
    }),
  ).toBe("Say only: I need Messages access first. You can review the text separately. Please use the card in chat.");
  expect(onCallNote({ type: "phone-access", plugin: reason, action: reason })).toBe(
    "Say only: I need access to a feature on your phone. Please use the card in chat.",
  );
});
