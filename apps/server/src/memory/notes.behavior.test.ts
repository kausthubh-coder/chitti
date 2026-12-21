import { expect, test } from "bun:test";
import { TEAM } from "@chitti/core/protocol";
import { decide } from "../commands/commands.logic.ts";
import { openEventLog } from "../events/eventLog.ts";
import { memoryNote, recall, taskMemory } from "./memory.logic.ts";
import { NOTE_IDLE_MS } from "./notes.logic.ts";
import { createNoteTaker } from "./notes.ts";

const T0 = Date.UTC(2026, 9, 28, 14);

function fixture(answers: unknown[]) {
  const log = openEventLog(":memory:", () => T0);
  let n = 0;
  const id = () => `id-${++n}`;
  log.append(...decide(log.state(), { type: "bot.create", id: "school", about: "", apps: [] }, T0, id));
  const say = (kind: "user" | "bot", text: string, at: number) => {
    const itemId = id();
    log.append({
      type: "item.added",
      item:
        kind === "user"
          ? { id: itemId, botId: "school", at, kind, text }
          : { id: itemId, botId: "school", at, kind, text, harness: "claude" },
    });
    return itemId;
  };
  const prompts: string[] = [];
  const takeNotes = createNoteTaker(
    log,
    async (prompt) => {
      prompts.push(prompt);
      return JSON.stringify(answers[prompts.length - 1] ?? { facts: [] });
    },
    id,
  );
  return { log, id, say, prompts, takeNotes };
}

test("the first look at a bot only marks where its chat is, so old history isn't mined", async () => {
  const { log, say, prompts, takeNotes } = fixture([]);
  say("user", "I'm vegetarian.", T0);
  expect(await takeNotes(T0 + NOTE_IDLE_MS * 2)).toBe(0);
  expect(prompts).toEqual([]);
  expect(log.state().notedAt).toEqual({ school: T0 });
  log.close();
});

test("after a quiet chat, facts save at once with Undo, his own words marked as his, and nothing is read twice", async () => {
  const later = T0 + 60_000;
  const answers: unknown[] = [];
  const { log, say, prompts, takeNotes } = fixture(answers);
  say("bot", "Older message.", T0);
  await takeNotes(T0);
  const mine = say("user", "Remember I'm vegetarian, and ST 370 HW19 is due Oct 29.", later);
  const relay = say("user", "(From the Mac setup thread) He wants dark mode everywhere.", later + 1);
  const reply = say("bot", "Noted. Moodle's Panopto videos need a normal tab.", later + 2);
  const answer = {
    facts: [
      { text: "He is vegetarian.", scope: "global", said: true, itemId: mine, quote: "I'm vegetarian" },
      {
        text: "ST 370 HW19 is due October 29.",
        scope: "bot",
        said: true,
        itemId: mine,
        quote: "ST 370 HW19 is due Oct 29",
        until: "2026-10-29",
      },
      { text: "He wants dark mode everywhere.", scope: "global", said: true, itemId: relay, quote: "dark mode" },
      {
        text: "Panopto videos on Moodle need a normal tab.",
        scope: "bot",
        said: true,
        itemId: reply,
        quote: "Panopto",
      },
      { text: "He likes oat milk.", scope: "global", said: true, itemId: mine, quote: "oat milk" },
      { text: "His Duo code is 482913.", scope: "bot", said: true, itemId: mine, quote: "vegetarian" },
    ],
  };
  answers.push(answer);
  expect(await takeNotes(later + NOTE_IDLE_MS - 1)).toBe(0);
  expect(prompts).toEqual([]);
  expect(await takeNotes(later + NOTE_IDLE_MS + 5)).toBe(5);
  expect(prompts[0]).toContain(`[${mine}] him: Remember I'm vegetarian`);
  expect(prompts[0]).not.toContain("Older message.");

  const facts = Object.values(log.state().facts);
  expect(facts.map((f) => [f.scope, f.text, f.source, f.until ?? null])).toEqual([
    [TEAM, "He is vegetarian.", "you said it in chat", null],
    [
      "school",
      "ST 370 HW19 is due October 29.",
      "you said it in chat",
      new Date(2026, 9, 29, 23, 59, 59, 999).getTime(),
    ],
    [TEAM, "He wants dark mode everywhere.", "learned from chat", null],
    ["school", "Panopto videos on Moodle need a normal tab.", "learned from chat", null],
    [TEAM, "He likes oat milk.", "learned from chat", null],
  ]);
  expect(log.state().bots.school!.items.filter((item) => item.kind === "note")).toEqual([]);
  expect(log.state().notedAt.school).toBe(later + 2);
  expect(await takeNotes(later + NOTE_IDLE_MS * 3)).toBe(0);
  expect(prompts).toHaveLength(1);
  log.close();
});

test("a correction in his words updates the old fact; a guess saves at once, both without a chat line", async () => {
  const later = T0 + 60_000;
  const answers: unknown[] = [];
  const { log, say, takeNotes } = fixture(answers);
  say("bot", "Hi.", T0);
  await takeNotes(T0);
  log.append({
    type: "fact.added",
    fact: { id: "old", scope: "school", text: "Office hours are Monday.", source: "Moodle", at: T0, pinned: false },
  });
  const mine = say("user", "Office hours moved to Tuesday 2 PM.", later);
  answers.push({
    facts: [
      {
        text: "Office hours are Tuesday at 2 PM.",
        scope: "bot",
        said: true,
        itemId: mine,
        quote: "moved to Tuesday 2 PM",
        replaces: "old",
      },
      { text: "He prefers afternoon office hours.", scope: "bot", said: false },
    ],
  });
  expect(await takeNotes(later + NOTE_IDLE_MS)).toBe(2);
  expect(log.state().facts.old).toMatchObject({
    text: "Office hours are Tuesday at 2 PM.",
    source: "you said it in chat",
  });
  const added = Object.values(log.state().facts).find((f) => f.text === "He prefers afternoon office hours.");
  expect(added).toMatchObject({ scope: "school", source: "learned from chat", pinned: false });
  expect(log.state().bots.school!.items.filter((item) => item.kind === "note")).toEqual([]);
  log.close();
});

test("a bot mid-turn isn't read until its turn ends and the chat has been quiet", async () => {
  const { log, say, prompts, takeNotes } = fixture([]);
  say("bot", "Hi.", T0);
  await takeNotes(T0);
  say("user", "I'm vegetarian.", T0 + 1000);
  log.append({ type: "turn.started", botId: "school", turnId: "t1", harness: "claude" });
  expect(await takeNotes(T0 + 1000 + NOTE_IDLE_MS * 2)).toBe(0);
  expect(prompts).toEqual([]);
  log.close();
});

test("the note-taker skips rules about using AI and is told not to pick them", async () => {
  const later = T0 + 60_000;
  const answers: unknown[] = [];
  const { log, say, prompts, takeNotes } = fixture(answers);
  say("bot", "Hi.", T0);
  await takeNotes(T0);
  const mine = say("user", "ST 370 says no AI on WebAssign. Exams are in SAS Hall 1102.", later);
  answers.push({
    facts: [
      {
        text: "ST 370 says no AI should be used on WebAssign.",
        scope: "bot",
        said: true,
        itemId: mine,
        quote: "no AI on WebAssign",
      },
      { text: "ST 370 exams are in SAS Hall 1102.", scope: "bot", said: true, itemId: mine, quote: "SAS Hall 1102" },
    ],
  });
  expect(await takeNotes(later + NOTE_IDLE_MS)).toBe(1);
  expect(prompts[0]).toContain("- Never rules or policies about using AI");
  expect(Object.values(log.state().facts).map((f) => f.text)).toEqual(["ST 370 exams are in SAS Hall 1102."]);
  log.close();
});

test("an unavailable note-taker names each bot's error and retries a preference without rereading on every scheduler tick", async () => {
  const { log, say, id, takeNotes } = fixture([]);
  say("bot", "Welcome", T0);
  await takeNotes(T0);
  const text = "Leave my GPA off LinkedIn.";
  const itemId = say("user", text, T0 + 1);
  const prompts: string[] = [];
  const retry = createNoteTaker(
    log,
    async (prompt) => {
      prompts.push(prompt);
      if (prompts.length === 1) throw new Error("quota");
      if (prompts.length === 2) return "incomplete response";
      return JSON.stringify({ facts: [{ text, scope: "bot", said: true, quote: text, itemId }] });
    },
    id,
  );
  const due = T0 + NOTE_IDLE_MS + 1;
  await expect(retry(due)).rejects.toThrow(
    "Could not read all chats for memory (school: quota). Will retry after ten minutes.",
  );
  expect(log.state().notedAt.school).toBe(T0);
  await retry(due + 30_000);
  expect(prompts).toHaveLength(1);
  await expect(retry(due + NOTE_IDLE_MS)).rejects.toThrow(/\(school: .+\)/);
  expect(log.state().notedAt.school).toBe(T0);
  expect(await retry(due + 2 * NOTE_IDLE_MS)).toBe(1);
  expect(prompts.every((p) => p.includes(text))).toBe(true);
  expect(Object.values(log.state().facts)).toMatchObject([{ text, source: "you said it in chat" }]);
  expect(await retry(due + 3 * NOTE_IDLE_MS)).toBe(0);
  log.close();
});

test("an edit or deletion while the note-taker reads wins over its late correction", async () => {
  for (const action of ["edit", "delete"]) {
    const { log, say, id, takeNotes } = fixture([]);
    say("bot", "Hi", T0);
    await takeNotes(T0);
    log.append(...decide(log.state(), { type: "fact.add", scope: "school", text: "Prefers Mondays." }, T0, id));
    const factId = Object.keys(log.state().facts)[0]!;
    const itemId = say("user", "I prefer Tuesdays.", T0 + 1);
    const read = createNoteTaker(
      log,
      async () => {
        if (action === "edit")
          log.append(
            ...decide(log.state(), { type: "fact.update", factId, patch: { text: "Prefers Fridays." } }, T0 + 2, id),
          );
        else log.append({ type: "fact.removed", factId });
        return JSON.stringify({
          facts: [
            {
              scope: "bot",
              text: "Prefers Tuesdays.",
              said: true,
              itemId,
              quote: "I prefer Tuesdays.",
              replaces: factId,
            },
          ],
        });
      },
      id,
    );
    expect(await read(T0 + NOTE_IDLE_MS + 1)).toBe(0);
    expect(Object.values(log.state().facts).map((f) => f.text)).toEqual(action === "edit" ? ["Prefers Fridays."] : []);
    log.close();
  }
});

test("a correction with a pinned, unknown or wrong-scope target never becomes a new fact", async () => {
  const answers: unknown[] = [];
  const { log, say, takeNotes } = fixture(answers);
  say("bot", "Hi", T0);
  await takeNotes(T0);
  for (const id of ["pinned", "shared"])
    log.append({
      type: "fact.added",
      fact: {
        id,
        scope: id === "shared" ? TEAM : "school",
        pinned: id === "pinned",
        at: T0,
        text: id,
        source: "you said it",
      },
    });
  const itemId = say("user", "Leave it out.", T0 + 1);
  answers.push({
    facts: ["pinned", "shared", "missing"].map((replaces) => ({
      text: `Leave out ${replaces}`,
      scope: "bot",
      said: true,
      itemId,
      quote: "Leave it out.",
      replaces,
    })),
  });
  expect(await takeNotes(T0 + NOTE_IDLE_MS + 1)).toBe(0);
  expect(Object.values(log.state().facts).map((f) => f.text)).toEqual(["pinned", "shared"]);
  log.close();
});

test("the latest quoted correction wins across bots and reaches each resumed session once", async () => {
  const answers: unknown[] = [];
  const { log, say, takeNotes, id, prompts } = fixture(answers);
  say("bot", "Hi", T0);
  await takeNotes(T0);
  log.append(...decide(log.state(), { type: "bot.create", id: "travel", about: "", apps: [] }, T0, id));
  log.append(...decide(log.state(), { type: "fact.add", scope: TEAM, text: "My timezone is Pacific." }, T0, id));
  const factId = Object.keys(log.state().facts)[0]!;
  const since = log.state().seq;
  const correction = (zone: string, at: number) => {
    const text = `My timezone is ${zone}.`;
    return { scope: "global", text, said: true, itemId: say("user", text, at), quote: text, replaces: factId };
  };
  const early = correction("Central", T0 + 1);
  const latest = correction("Eastern", T0 + 2);
  log.append({
    type: "item.added",
    item: { id: id(), kind: "user", botId: "school", at: T0 + 3, text: "Private selection", privateToChat: true },
  });
  answers.push({ facts: [early, latest, { ...early, text: "Probably Mountain.", said: false }] });
  let cursorAtWrite: number | undefined;
  log.subscribe((event) => {
    if (event.type === "fact.updated") cursorAtWrite = log.state().notedAt.school;
  });
  const now = T0 + NOTE_IDLE_MS + 3;
  expect(await takeNotes(now)).toBe(1);
  expect(prompts[0]).not.toContain("Private selection");
  expect(log.state().facts[factId]).toMatchObject({ text: latest.text, source: "you said it in chat", scope: TEAM });
  expect(cursorAtWrite).toBe(T0 + 2);
  for (const botId of ["school", "travel"]) {
    expect(recall(log.state(), botId, "time zone").map((f) => f.text)).toEqual([latest.text]);
    expect(taskMemory(log.state(), botId, "What is my time zone?", now)).toContain(latest.text);
    expect(memoryNote(log.state(), botId, since, T0, now)).toContain(`[${factId}] ${latest.text}`);
    expect(memoryNote(log.state(), botId, log.state().seq, now, now)).toBe("");
  }
  expect(log.since(since).map((event) => event.type)).toEqual([
    "item.added",
    "item.added",
    "item.added",
    "fact.updated",
    "memory.noted",
  ]);
  log.close();
});

test("a late addition cannot restore the fact deleted while extracting notes", async () => {
  const { log, say, id, takeNotes } = fixture([]);
  say("bot", "Hi", T0);
  await takeNotes(T0);
  const text = "Prefers afternoon labs.";
  const factId = id();
  log.append({
    type: "fact.added",
    fact: { id: factId, scope: "school", text, source: "you said it", pinned: false, at: T0 },
  });
  say("user", text, T0 + 1);
  const read = createNoteTaker(
    log,
    async () => {
      log.append({ type: "fact.removed", factId });
      return JSON.stringify({ facts: [{ scope: "bot", text, said: false }] });
    },
    id,
  );
  expect(await read(T0 + NOTE_IDLE_MS + 1)).toBe(0);
  expect(log.state().facts).toEqual({});
  log.close();
});
