import { expect, onTestFinished, test } from "bun:test";
import type { Command, Fact } from "@chitti/core/protocol";
import { applyEvent, emptyState } from "@chitti/core/state.logic";
import { decide } from "../commands/commands.logic.ts";
import { openEventLog } from "../events/eventLog.ts";
import { taskMemory } from "./memory.logic.ts";

const now = Date.UTC(2026, 11, 20, 15);
const minute = 60_000;
const day = 86_400_000;

function chat() {
  const log = openEventLog(":memory:", () => now);
  onTestFinished(() => log.close());
  let n = 0;
  const id = (prefix = "item") => `${prefix}-${++n}`;
  const run = (command: Command) => log.append(...decide(log.state(), command, now, () => id()));
  run({ type: "bot.create", id: "office", about: "Coordinate conferences", apps: [] });
  run({ type: "bot.create", id: "travel", about: "Plan trips and bookings", apps: [], memoryFrom: ["office"] });
  run({ type: "bot.create", id: "dinner", about: "Book restaurants", apps: [] });
  let at = now - 3 * 60 * minute;
  const user = (botId: string, text: string, extra: { privateToChat?: true; replyTo?: string } = {}) => {
    at += minute;
    const replyTo = extra.replyTo ? { replyTo: { id: extra.replyTo, from: botId, text: "" } } : {};
    const item = {
      id: id("u"),
      botId,
      text,
      at,
      kind: "user" as const,
      privateToChat: extra.privateToChat,
      ...replyTo,
    };
    log.append({ type: "item.added", item });
    return item.id;
  };
  const bot = (botId: string, text: string, privateToChat?: true) => {
    at += minute;
    const item = { id: id("b"), botId, text, at, kind: "bot" as const, harness: "claude" as const, privateToChat };
    log.append({ type: "item.added", item });
    return item;
  };
  const fact = (scope: string, text: string, patch: Partial<Fact> = {}) => {
    const added = { id: id("f"), scope, text, at, pinned: false, source: "calendar", ...patch };
    log.append({ type: "fact.added", fact: added });
    return added.id;
  };
  const reported = (reply: { id: string; botId: string; at: number }, quote: string) =>
    fact(reply.botId, quote, { source: "work log", at: reply.at, workLog: { itemId: reply.id, at: reply.at } });
  const decided = (botId: string, itemId: string, text: string) =>
    fact(botId, text, { source: `your decision in chat [${itemId}]` });
  const state = () => log.since(0).reduce(applyEvent, emptyState());
  return { user, bot, fact, reported, decided, state, run };
}

function raleighHotels(c: ReturnType<typeof chat>) {
  const ask = c.user("travel", "Find a hotel near the Raleigh convention center for Friday night.");
  const reply = c.bot(
    "travel",
    "I found three hotels near the Raleigh convention center. Option 1 is Hilton Garden Inn at $189. Option 2 is Marriott City Center at $214. Option 3 is Hyatt House at $176.",
  );
  const third = c.reported(reply, "Option 3 is Hyatt House at $176.");
  const first = c.reported(reply, "Option 1 is Hilton Garden Inn at $189.");
  const second = c.reported(reply, "Option 2 is Marriott City Center at $214.");
  return { ask, reply, first, second, third };
}

const order = (note: string, ids: string[]) => ids.map((id) => note.indexOf(`[${id}]`));

test("'what about the second option?' brings back the bot's own listed options in their original order", () => {
  const c = chat();
  c.fact("office", "Second option for the airport shuttle is the 8am van.", { source: "you said it" });
  c.fact("travel", "Boston flight option 2 is JetBlue at 6pm.", { at: now - 20 * day });
  const hotels = raleighHotels(c);
  c.user("travel", "What about the second option?");
  const note = taskMemory(c.state(), "travel", "What about the second option?", now);
  const positions = order(note, [hotels.first, hotels.second, hotels.third]);
  expect(positions.every((p) => p >= 0)).toBe(true);
  expect(positions).toEqual(positions.toSorted((a, b) => a - b));
  expect(note).toContain(`message ${hotels.reply.id}`);
  expect(note).toContain(`[${hotels.ask}]`);
  expect(note).not.toMatch(/shuttle|JetBlue/);
  expect(note).toContain("never grant approval");
});

test("after a topic change 'do the other one' points at the newest exchange, and a named topic searches normally", () => {
  const c = chat();
  const hotels = raleighHotels(c);
  const ask = c.user("travel", "Now look at Boston flights for Monday morning.");
  const reply = c.bot("travel", "Two Boston flights fit Monday. Delta leaves at 7:05am. JetBlue leaves at 9:40am.");
  const delta = c.reported(reply, "Delta leaves at 7:05am.");
  const jetblue = c.reported(reply, "JetBlue leaves at 9:40am.");
  c.user("travel", "Do the other one");
  const note = taskMemory(c.state(), "travel", "Do the other one", now);
  expect(note).toContain(`[${ask}]`);
  const positions = order(note, [delta, jetblue]);
  expect(positions[0]).toBeGreaterThan(-1);
  expect(positions[0]).toBeLessThan(positions[1]!);
  for (const old of [hotels.first, hotels.second, hotels.third]) expect(note).not.toContain(`[${old}]`);

  const refundable = c.fact("travel", "Raleigh hotels need a refundable rate.", { source: "you said it" });
  c.user("travel", "What about Raleigh?");
  const named = taskMemory(c.state(), "travel", "What about Raleigh?", now);
  expect(named).toContain(`[${refundable}]`);
  expect(named).not.toMatch(/JetBlue|Delta|refers back/);
});

test("replying to an earlier answer anchors the follow-up to that answer, not the latest topic", () => {
  const c = chat();
  const hotels = raleighHotels(c);
  c.user("travel", "Now look at Boston flights for Monday morning.");
  const reply = c.bot("travel", "Two Boston flights fit Monday. Delta leaves at 7:05am. JetBlue leaves at 9:40am.");
  c.reported(reply, "Delta leaves at 7:05am.");
  c.user("travel", "Use the second option instead", { replyTo: hotels.reply.id });
  const note = taskMemory(c.state(), "travel", "Use the second option instead", now);
  expect(note).toContain(`[${hotels.second}]`);
  expect(note).toContain(`[${hotels.reply.id}]`);
  expect(note).not.toContain("Delta");
});

test("a correction keeps both decisions in the order he made them, and continuing never reads as approval", () => {
  const c = chat();
  c.user("dinner", "Book a table for four on Saturday around 7pm.");
  c.bot("dinner", "Lantern has 7:15pm and Bida Manda has 7pm. Which do you want?");
  const pick = c.user("dinner", "Go with the first one");
  const first = c.decided("dinner", pick, "Saturday dinner for four is at Lantern.");
  const change = c.user("dinner", "Actually the other one instead");
  const second = c.decided("dinner", change, "Saturday dinner for four moved to Bida Manda at 7pm.");
  const stop = c.bot("dinner", "I stopped before submitting the Bida Manda booking for 7pm. It needs your approval.");
  const stopped = c.reported(stop, "I stopped before submitting the Bida Manda booking for 7pm.");
  c.fact("dinner", "Prefers window seats for Saturday dinner.", { source: "you said it" });
  c.user("dinner", "Continue where you stopped");
  const note = taskMemory(c.state(), "dinner", "Continue where you stopped", now);
  const positions = order(note, [first, second, stopped]);
  expect(positions[0]).toBeGreaterThan(-1);
  expect(positions).toEqual(positions.toSorted((a, b) => a - b));
  expect(note).toContain("a later decision replaces an earlier one");
  expect(note).toContain("Prefers window seats");
  expect(note).toContain("never grant approval");
  expect(note).toContain("Never approval");
});

test("a correction that names the new target starts a new thread, so the replaced choice drops out", () => {
  const c = chat();
  c.user("dinner", "Book a table for four on Saturday around 7pm.");
  c.bot("dinner", "Lantern has 7:15pm and Bida Manda has 7pm. Which do you want?");
  const pick = c.user("dinner", "Go with Lantern");
  const first = c.decided("dinner", pick, "Saturday dinner for four is at Lantern.");
  const change = c.user("dinner", "Actually switch to Bida Manda");
  const second = c.decided("dinner", change, "Saturday dinner for four moved to Bida Manda at 7pm.");
  c.user("dinner", "Keep going");
  const note = taskMemory(c.state(), "dinner", "Keep going", now);
  expect(note).toContain(`[${change}]`);
  expect(note).toContain(`[${second}]`);
  expect(note).not.toContain(`[${first}]`);
});

test("private messages, relays, other bots and secrets never become the follow-up's context", () => {
  for (const setup of ["private ask", "private reply", "private follow-up", "relay"] as const) {
    const c = chat();
    c.fact("travel", "Raleigh hotels need a refundable rate.", { source: "you said it" });
    const ask = c.user(
      "travel",
      setup === "relay" ? "(From office) Find a Raleigh hotel" : "Find a Raleigh hotel for Friday",
      setup === "private ask" ? { privateToChat: true } : {},
    );
    const reply = c.bot(
      "travel",
      "Option 1 is Hilton Garden Inn at $189.",
      setup === "private reply" ? true : undefined,
    );
    c.reported(reply, "Option 1 is Hilton Garden Inn at $189.");
    c.user("travel", "Do the first one", setup === "private follow-up" ? { privateToChat: true } : {});
    const note = taskMemory(c.state(), "travel", "Do the first one", now);
    expect(note).not.toContain("Hilton");
    if (setup === "private reply") continue;
    expect(note).not.toContain(ask);
    expect(note).not.toContain("refundable");
  }

  const c = chat();
  c.user("office", "Compare the Raleigh shuttle options.");
  const office = c.bot("office", "Option 1 is the 8am van. Option 2 is the 9am bus.");
  c.reported(office, "Option 1 is the 8am van.");
  c.user("travel", "Find a Raleigh hotel for Friday");
  const reply = c.bot("travel", "Option 1 is Hilton Garden Inn at $189.");
  c.reported(reply, "Option 1 is Hilton Garden Inn at $189.");
  c.fact("travel", "Hilton door code is 4471.", { source: "work log", workLog: { itemId: reply.id, at: reply.at } });
  c.user("travel", "Do the first one");
  const note = taskMemory(c.state(), "travel", "Do the first one", now);
  expect(note).toContain("Hilton");
  expect(note).not.toMatch(/8am van|4471/);
  c.user("travel", "Book the Hilton. The door code is 4471.");
  c.user("travel", "Do the first one");
  expect(taskMemory(c.state(), "travel", "Do the first one", now)).toBe("");
  expect(taskMemory(c.state(), "dinner", "Do the first one", now)).toBe("");
});

test("an old or unrelated exchange gives no context instead of a guessed target", () => {
  const c = chat();
  raleighHotels(c);
  c.user("travel", "What about the second option?");
  expect(taskMemory(c.state(), "travel", "What about the second option?", now + 8 * day)).toBe("");

  const fresh = chat();
  fresh.fact("travel", "Second option for Raleigh parking is the deck on Lenoir Street.", { source: "you said it" });
  fresh.user("travel", "What about the second option?");
  expect(taskMemory(fresh.state(), "travel", "What about the second option?", now)).toBe("");
});

test("repeated follow-ups keep the original anchor, restated options appear once, and a long answer stays bounded", () => {
  const c = chat();
  const ask = c.user("travel", "List every Raleigh hotel under $250 for Friday.");
  const reply = c.bot(
    "travel",
    Array.from({ length: 30 }, (_, i) => `Option ${i + 1} is Raleigh hotel number ${i + 1} at $${150 + i}.`).join(" "),
  );
  for (let i = 0; i < 30; i++) c.reported(reply, `Option ${i + 1} is Raleigh hotel number ${i + 1} at $${150 + i}.`);
  const again = c.bot("travel", "Option 1 is Raleigh hotel number 1 at $150.");
  c.reported(again, "Option 1 is Raleigh hotel number 1 at $150.");
  c.user("travel", "Keep going");
  c.bot("travel", "Still checking cancellation rules.");
  c.user("travel", "Use the first one");
  const note = taskMemory(c.state(), "travel", "Use the first one", now);
  expect(note).toContain(`[${ask}]`);
  expect(note.match(/Raleigh hotel number 1 at \$150/g)).toHaveLength(1);
  expect(note.length).toBeLessThanOrEqual(2000);
  expect(note.indexOf("number 1 at")).toBeLessThan(note.indexOf("number 2 at"));
});

test("a follow-up in a long busy chat stays fast", () => {
  const c = chat();
  for (let i = 0; i < 1500; i++) {
    c.user("travel", `Check Durham errand ${i}.`);
    const reply = c.bot("travel", `Durham errand ${i} is done.`);
    c.reported(reply, `Durham errand ${i} is done.`);
  }
  raleighHotels(c);
  c.user("travel", "What about the second option?");
  const state = c.state();
  const started = performance.now();
  for (let i = 0; i < 20; i++) taskMemory(state, "travel", "What about the second option?", now);
  expect((performance.now() - started) / 20).toBeLessThan(25);
  expect(taskMemory(state, "travel", "What about the second option?", now)).not.toContain("Durham");
});
