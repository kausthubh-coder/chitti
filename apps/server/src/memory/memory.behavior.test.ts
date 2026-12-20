import { expect, test } from "bun:test";
import { botMemory } from "@chitti/core/botAccess.logic";
import { Command, TEAM } from "@chitti/core/protocol";
import { applyEvent, emptyState } from "@chitti/core/state.logic";
import { decide } from "../commands/commands.logic.ts";
import { openEventLog } from "../events/eventLog.ts";
import { factsFor, memoryBlock, memoryNote, recall } from "./memory.logic.ts";
import { applyLeftoverSuggestions, createTidy } from "./tidy.ts";

const DAY = Date.UTC(2026, 9, 24);

function fixture() {
  const log = openEventLog(":memory:", () => DAY);
  let n = 0;
  const id = () => `id-${++n}`;
  for (const botId of ["school", "study", "inbox"])
    log.append(
      ...decide(
        log.state(),
        {
          type: "bot.create",
          id: botId,
          about: "",
          apps: [],
          ...(botId === "study" ? { memoryFrom: ["school"] } : {}),
        },
        1,
        id,
      ),
    );
  const add = (scope: string, text: string, pinned = false, at = DAY) => {
    const factId = id();
    log.append({ type: "fact.added", fact: { id: factId, scope, text, source: "he said it", at, pinned } });
    return factId;
  };
  const run = (command: Parameters<typeof decide>[1], now = DAY) =>
    log.append(...decide(log.state(), command, now, id));
  return { log, id, add, run };
}

test("the prompt block a bot gets has a global heading and a bot heading, with ids, scope, source and date", () => {
  const { log, add } = fixture();
  const rule = add(TEAM, "Always ask before paying.", true);
  const tz = add(TEAM, "He lives in Eastern time.");
  const own = add("study", "He reviews flashcards on Sundays.", false, DAY + 60_000);
  const read = add("school", "CS 3330 quizzes close Friday at noon.");
  add("inbox", "The landlord emails on the 1st.");
  const block = memoryBlock(log.state(), "study");
  console.log(`Prompt block for study:${block}`);
  expect(block).toBe(
    [
      "",
      "",
      "Global memory, shared by every bot (pinned first, then newest; newer beats older):",
      `- [${rule}] Always ask before paying. (scope: global; source: he said it; date: 2026-10-24; pinned)`,
      `- [${tz}] He lives in Eastern time. (scope: global; source: he said it; date: 2026-10-24)`,
      "",
      "Bot memory: your own facts and those of bots you read from (pinned first, then newest; newer beats older):",
      `- [${own}] He reviews flashcards on Sundays. (scope: study; source: he said it; date: 2026-10-24)`,
      `- [${read}] CS 3330 quizzes close Friday at noon. (scope: school; source: he said it; date: 2026-10-24)`,
    ].join("\n"),
  );
  expect(memoryBlock(log.state(), "inbox")).toContain("Bot memory: your own facts");
  expect(memoryBlock(fixture().log.state(), "inbox")).toContain("Nothing saved yet.");
  log.close();
});

const courseNote = (i: number) =>
  `CSC 230 note ${i}: exercises live on the course GitHub Pages site, homework is graded in Gradescope, and late work loses ten percent a day.`;

test("a bot with a school-sized memory sees every fact it can read, not a fixed count", () => {
  const { log, add } = fixture();
  add(TEAM, "Always ask before paying.", true, 1);
  for (let i = 0; i < 94; i++) add("school", courseNote(i), false, i + 2);
  for (let i = 0; i < 20; i++) add("inbox", `Private inbox detail ${i}`, true, i + 2);
  const found = factsFor(log.state(), "study");
  expect(found).toHaveLength(95);
  expect(found.filter((f) => f.scope === "inbox")).toEqual([]);
  expect(memoryBlock(log.state(), "study")).not.toContain("didn't fit");
  log.close();
});

test("past the token budget, pinned facts stay, the oldest drop, and the block says how many to recall", () => {
  const { log, add } = fixture();
  const pinnedOld = add("school", "Moodle uses Eastern time.", true, 1);
  for (let i = 0; i < 400; i++) add("school", courseNote(i), false, i + 2);
  const found = factsFor(log.state(), "school");
  const hidden = 401 - found.length;
  expect(found[0]!.id).toBe(pinnedOld);
  expect(found[1]!.text).toBe(courseNote(399));
  expect(found.at(-1)!.text).toBe(courseNote(401 - found.length));
  expect(found).toHaveLength(392);
  expect(memoryBlock(log.state(), "school")).toEndWith(
    `\n\n${hidden} older facts didn't fit here; use recall to find them.`,
  );
  log.close();
});

test("recall ranks the whole phrase, then whole words, then prefixes, and never shows other bots' facts", () => {
  const { log, add } = fixture();
  const prefix = add(TEAM, "Payment rules change", false, 5);
  const words = add("school", "Tuition: pay it in person", false, 1);
  const phrase = add(TEAM, "Pay tuition before classes", false, 2);
  add("inbox", "Pay tuition secretly", true, 9);
  add(TEAM, "Unrelated fact about lunch");
  expect(recall(log.state(), "study", "pay tuition").map((f) => f.id)).toEqual([phrase, words, prefix]);
  expect(recall(log.state(), "study", "zzz")).toEqual([]);
  expect(recall(log.state(), "study", "!!")).toEqual([]);
  log.close();
});

test("moving a fact keeps its id, source and date and rejects duplicates", () => {
  const { log, add, run, id } = fixture();
  const factId = add("school", "Uses Eastern time", true, 7);
  expect(
    decide(log.state(), { type: "fact.update", factId, patch: { text: "Uses Eastern time", scope: "school" } }, 2, id),
  ).toEqual([]);
  run({ type: "fact.update", factId, patch: { pinned: false } });
  run({ type: "fact.update", factId, patch: { scope: TEAM } });
  expect(log.state().facts[factId]).toEqual({
    id: factId,
    scope: TEAM,
    text: "Uses Eastern time",
    pinned: false,
    at: 7,
    source: "he said it",
  });
  const duplicate = add("inbox", "uses eastern  time!");
  expect(() => decide(log.state(), { type: "fact.update", factId: duplicate, patch: { scope: TEAM } }, 3, id)).toThrow(
    "Already remembered in this memory or Everyone.",
  );
  expect(() => decide(log.state(), { type: "fact.update", factId, patch: { scope: "missing" } }, 3, id)).toThrow(
    "There's no bot",
  );
  log.close();
});

test("rewriting a fact stamps it as new and says who changed it", () => {
  const { log, add, run } = fixture();
  const factId = add("school", "Quizzes close at noon", false, 1);
  run({ type: "fact.update", factId, patch: { text: "  Quizzes close at 11:59 pm " } }, 500);
  expect(log.state().facts[factId]).toMatchObject({
    text: "Quizzes close at 11:59 pm",
    source: "you edited it",
    at: 500,
  });
  expect(() =>
    decide(log.state(), { type: "fact.update", factId, patch: { text: "My password is hunter2" } }, 3, () => "x"),
  ).toThrow("Facts cannot be empty or hold codes, passwords or card numbers.");
  log.close();
});

test("the memory note lists what changed since the cursor: additions, corrections, moves out and deletions", () => {
  const { log, add, run } = fixture();
  const factId = add("school", "Old cutoff");
  const since = log.state().seq;
  expect(memoryNote(log.state(), "study", since, DAY)).toBe("");
  add("inbox", "Private inbox fact");
  expect(memoryNote(log.state(), "study", since, DAY)).toBe("");
  run({ type: "fact.update", factId, patch: { text: "New cutoff" } });
  expect(memoryNote(log.state(), "study", since, DAY)).toBe(
    `\n\nNew in memory since last turn (these replace earlier versions of the same ids):\n- [${factId}] New cutoff (scope: school; source: you edited it; date: 2026-10-24)`,
  );
  run({ type: "fact.update", factId, patch: { scope: "inbox" } });
  const globalId = add(TEAM, "Team fact");
  run({ type: "fact.remove", factId: globalId });
  expect(memoryNote(log.state(), "study", since, DAY)).toBe(
    [
      "",
      "",
      "New in memory since last turn (these replace earlier versions of the same ids):",
      `- [${globalId}] Removed from your memory; disregard it.`,
      `- [${factId}] Removed from your memory; disregard it.`,
    ].join("\n"),
  );
  expect(memoryNote(log.state(), "inbox", since, DAY)).toContain(`[${factId}] New cutoff (scope: inbox;`);
  expect(memoryNote(log.state(), "study", log.state().seq, DAY)).toBe("");
  log.close();
});

test("a note with more than 12 changes is a fresh memory snapshot instead", () => {
  const { log, add } = fixture();
  const since = log.state().seq;
  for (let i = 0; i < 13; i++) add(TEAM, `Rule number ${i}`);
  const note = memoryNote(log.state(), "school", since, DAY);
  expect(note).toStartWith(
    "\n\nNew in memory since last turn. This replaces the memory you saw before; use recall for older facts.\n\nGlobal memory, shared by every bot",
  );
  expect(note).toContain("Rule number 12");
  log.close();
});

test("deleting a bot tells the bots that read its memory to drop those facts; Everyone's name is reserved", () => {
  const { log, add, run, id } = fixture();
  const factId = add("school", "Course deadline rule");
  const since = log.state().seq;
  run({ type: "bot.delete", botId: "school" });
  expect(memoryNote(log.state(), "study", since, DAY)).toContain(`[${factId}] Removed from your memory; disregard it.`);
  expect(() => decide(log.state(), { type: "bot.create", id: TEAM, about: "", apps: [] }, 2, id)).toThrow("reserved");
  expect(() =>
    decide(log.state(), { type: "bot.create", id: "notes", about: "", apps: [], memoryFrom: ["school"] }, 2, id),
  ).toThrow("There's no bot");
  log.close();
});

test("editing memory sources changes only direct reads and survives replay", () => {
  const { log, add, run } = fixture();
  const shared = add(TEAM, "Shared deadline");
  const own = add("inbox", "Inbox deadline");
  const school = add("school", "School deadline");
  const study = add("study", "Study deadline");
  const change = () =>
    Command.parse(botMemory(log.state(), log.state().bots.inbox!.bot).choices.find((c) => c.id === "study")!.command);
  run(change());
  expect(log.state().bots.inbox!.bot.memoryFrom).toEqual(["study"]);
  expect(recall(log.state(), "inbox", "deadline").map((f) => f.id)).toEqual([shared, own, study]);
  expect(memoryBlock(log.state(), "inbox", DAY)).not.toContain("School deadline");
  expect(log.since(0).reduce(applyEvent, emptyState())).toEqual(log.state());
  const since = log.state().seq;
  run(change());
  run({ type: "fact.update", factId: study, patch: { text: "Revised deadline" } });
  expect(recall(log.state(), "inbox", "deadline").map((f) => f.id)).toEqual([shared, own]);
  expect(memoryNote(log.state(), "inbox", since, DAY)).toBe("");
  expect(
    factsFor(log.state(), "study")
      .map((f) => f.id)
      .sort(),
  ).toEqual([shared, school, study].sort());
  expect(log.since(0).reduce(applyEvent, emptyState())).toEqual(log.state());
  log.close();
});

test("stale memory edits cannot restore a revoked source or attach a replacement bot", () => {
  const { log, run, add } = fixture();
  const change = (reader: string, source: string) =>
    botMemory(log.state(), log.state().bots[reader]!.bot).choices.find((c) => c.id === source)!.command;
  const stale = change("study", "inbox");
  const oldRevoke = change("study", "school");
  run(oldRevoke);
  expect(() => run(stale)).toThrow("memory sources changed");
  const oldSource = change("study", "school");
  const oldReader = change("school", "inbox");
  run(change("study", "school"));
  run(change("inbox", "study"));
  const removed = add("school", "Course tips");
  const since = log.state().seq;
  run({ type: "bot.delete", botId: "school" });
  expect(memoryNote(log.state(), "study", since, DAY)).toContain(`[${removed}] Removed`);
  expect(memoryNote(log.state(), "inbox", since, DAY)).toBe("");
  run({ type: "bot.create", id: "school", about: "", apps: [] }, 1);
  add("school", "New tips");
  for (const command of [oldReader, oldSource]) expect(() => run(command)).toThrow("memory sources changed");
  const replayed = log.since(0).reduce(applyEvent, emptyState());
  expect(replayed).toEqual(log.state());
  expect(replayed.bots.study!.bot.memoryFrom).toEqual([]);
  expect(recall(replayed, "study", "tips")).toEqual([]);
  run(change("study", "school"));
  expect(() => run(oldRevoke)).toThrow("memory sources changed");
  log.close();
});

test("invalid memory sources reject the whole edit", () => {
  const { log, run } = fixture();
  for (const memoryFrom of [["study"], [TEAM], ["gone"], ["school", "school"], ["constructor"]]) {
    expect(() => run({ type: "bot.update", botId: "study", patch: { about: "Never saved", memoryFrom } })).toThrow();
  }
  expect(log.state().bots.study!.bot).toMatchObject({ about: "", memoryFrom: ["school"] });
  log.close();
});

test("a tidy run skips changes to facts that changed while the model was thinking", async () => {
  const { log, id, add } = fixture();
  const a = add("school", "Old rule");
  const b = add("school", "Another rule");
  const tidy = createTidy(
    log,
    async () => {
      log.append(...decide(log.state(), { type: "fact.update", factId: a, patch: { scope: TEAM } }, 3, id));
      return JSON.stringify({ changes: [{ kind: "merge", factIds: [a, b], text: "Merged rule" }] });
    },
    id,
  );
  expect(await tidy()).toBe(0);
  expect([log.state().facts[a]!.text, log.state().facts[b]!.text]).toEqual(["Old rule", "Another rule"]);
  log.close();
});

test("the nightly tidy applies its changes at once and never shows the model a pinned fact", async () => {
  const { log, id, add } = fixture();
  const a = add("school", "Gmail is read-only for school checks.");
  const b = add("school", "Never send mail during school checks.");
  const c = add("study", "Exam week ended Oct 20.");
  const pinned = add("study", "Always ask before paying.", true);
  const prompts: string[] = [];
  const tidy = createTidy(
    log,
    async (prompt) => {
      prompts.push(prompt);
      return JSON.stringify({
        changes: [
          { kind: "merge", factIds: [a, b], text: "School Gmail is read-only." },
          { kind: "forget", factIds: [c], text: null },
          { kind: "forget", factIds: [pinned], text: null },
        ],
      });
    },
    id,
  );
  expect(await tidy()).toBe(2);
  expect(prompts[0]).not.toContain(pinned);
  expect(Object.values(log.state().facts).map((f) => [f.id, f.text])).toEqual([
    [a, "School Gmail is read-only."],
    [pinned, "Always ask before paying."],
  ]);
  log.close();
});

test("a lone unpinned fact next to pinned ones is still tidied", async () => {
  const { log, id, add } = fixture();
  const pinned = add("school", "Always ask before paying.", true);
  const past = add("school", "The ST 370 midterm is Oct 20.");
  let asked = 0;
  const tidy = createTidy(
    log,
    async () => {
      asked++;
      return JSON.stringify({ changes: [{ kind: "forget", factIds: [past], text: null }] });
    },
    id,
  );
  expect(await tidy()).toBe(1);
  expect(asked).toBe(1);
  expect(Object.keys(log.state().facts)).toEqual([pinned]);
  log.close();
});

test("suggestions left from before memory managed itself are applied when the server starts", () => {
  const { log, id, add } = fixture();
  const a = add("school", "Prefers brief answers.");
  const b = add("school", "Likes short replies.");
  log.append(
    {
      type: "tidy.proposed",
      proposal: { id: "p1", kind: "merge", factIds: [a, b], text: "Likes short replies.", reason: "", at: 1 },
    },
    {
      type: "tidy.proposed",
      proposal: {
        id: "p2",
        kind: "add",
        factIds: [],
        text: "Rythm's blood test is $79 per kit.",
        reason: "From inbox's chat",
        at: 1,
        scope: "inbox",
      },
    },
  );
  applyLeftoverSuggestions(log, id, DAY);
  expect(log.state().tidy).toEqual({});
  expect(Object.values(log.state().facts).map((f) => [f.scope, f.text, f.source])).toEqual([
    ["school", "Likes short replies.", "he said it"],
    ["inbox", "Rythm's blood test is $79 per kit.", "learned from chat"],
  ]);
  log.close();
});

test("a fact with an end date leaves the prompt after that day, but recall still finds it", () => {
  const { log, run } = fixture();
  run({
    type: "fact.add",
    scope: "school",
    text: "ST 370 HW17 is due in WebAssign",
    source: "WebAssign",
    until: new Date(2026, 9, 26, 23, 59, 59, 999).getTime(),
  });
  const fact = Object.values(log.state().facts)[0]!;
  const lastDay = new Date(2026, 9, 26, 22).getTime();
  const after = new Date(2026, 9, 27, 9).getTime();
  expect(memoryBlock(log.state(), "school", lastDay)).toContain(
    `- [${fact.id}] ST 370 HW17 is due in WebAssign (scope: school; source: WebAssign; date: 2026-10-24; until: 2026-10-26)`,
  );
  expect(memoryBlock(log.state(), "school", after)).not.toContain(fact.id);
  expect(recall(log.state(), "school", "HW17").map((f) => f.id)).toEqual([fact.id]);
  run({ type: "fact.update", factId: fact.id, patch: { until: new Date(2026, 9, 30, 23, 59, 59, 999).getTime() } });
  expect(memoryBlock(log.state(), "school", after)).toContain(fact.id);
  log.close();
});

test("a session hears when a fact ends, even with no new event, and when its end date moves out", () => {
  const { log, add, run } = fixture();
  const due = add("school", "Problem Set 4 is due tonight.");
  run({ type: "fact.update", factId: due, patch: { until: new Date(2026, 9, 26, 23, 59, 59, 999).getTime() } });
  const since = log.state().seq;
  const sawAt = new Date(2026, 9, 26, 12).getTime();
  expect(memoryNote(log.state(), "school", since, sawAt, new Date(2026, 9, 26, 20).getTime())).toBe("");
  expect(memoryNote(log.state(), "school", since, sawAt, new Date(2026, 9, 27, 9).getTime())).toBe(
    `\n\nNew in memory since last turn (these replace earlier versions of the same ids):\n- [${due}] Ended 2026-10-26; no longer current. recall still finds it.`,
  );
  run({ type: "fact.update", factId: due, patch: { until: new Date(2026, 9, 30, 23, 59, 59, 999).getTime() } });
  expect(memoryNote(log.state(), "school", since, sawAt, new Date(2026, 9, 27, 9).getTime())).toContain(
    `- [${due}] Problem Set 4 is due tonight. (scope: school; source: he said it; date: 2026-10-24; until: 2026-10-30)`,
  );
  log.close();
});

test("Kausthubh can save a rule about using AI from the Memory page", () => {
  const { log, run } = fixture();
  const text = "ChatGPT is allowed for CSC 281 brainstorming";
  run({ type: "fact.add", scope: "school", text });
  expect(Object.values(log.state().facts).map((f) => f.text)).toEqual([text]);
  log.close();
});

test("a pending tidy proposal cannot undo an edit made after the proposal, even at the same time", () => {
  const { log, id, add, run } = fixture();
  const factId = add("school", "Office hours on Monday");
  log.append({
    type: "tidy.proposed",
    proposal: { id: "pending", kind: "forget", factIds: [factId], text: null, at: DAY, reason: "" },
  });
  run({ type: "fact.update", factId, patch: { text: "Office hours on Friday" } });
  applyLeftoverSuggestions(log, id, DAY);
  expect(log.state().facts[factId]?.text).toBe("Office hours on Friday");
  expect(log.state().tidy).toEqual({});
  log.close();
});

test("a tidy merge with a missing input cannot proceed with just the known subset", async () => {
  const { log, id, add } = fixture();
  const factIds = [add("school", "Office hours"), add("school", "Lab hours"), "missing"];
  const tidy = createTidy(
    log,
    async () => JSON.stringify({ changes: [{ kind: "merge", factIds, text: "Hours" }] }),
    id,
  );
  expect(await tidy()).toBe(0);
  expect(Object.keys(log.state().facts)).toEqual(factIds.slice(0, 2));
  log.close();
});

test("a full prompt and a resumed session keep a corrected preference alongside pins and recent facts", () => {
  const { log, add, run } = fixture();
  const pinned = add(TEAM, "Always ask before paying.", true, 1);
  const preference = add("school", "Prefers afternoon lab sections.", false, 2);
  const since = log.state().seq;
  run({ type: "fact.update", factId: preference, patch: { text: "Prefers morning lab sections." } }, 3);
  for (let i = 0; i < 400; i++) add("school", courseNote(i), false, i + 4);
  const state = log.since(0).reduce(applyEvent, emptyState());
  for (const prompt of [
    memoryBlock(state, "study"),
    memoryNote(state, "study", since, DAY),
    memoryNote(state, "study", 0, DAY),
  ]) {
    expect(prompt.includes("Prefers morning lab sections.")).toBe(true);
    expect(prompt).not.toContain("afternoon");
    expect(prompt).toContain(`[${pinned}]`);
    expect(prompt).toContain(courseNote(399));
    expect(prompt).toContain("didn't fit");
  }
  expect(recall(state, "study", `[${preference}]`)).toEqual([state.facts[preference]!]);
  expect(recall(state, "inbox", preference)).toEqual([]);
  log.close();
});

test("a resumed session with no cursor discards its old memory even after losing access to every fact", () => {
  const { log, add, run } = fixture();
  add("school", "School-only lab location.");
  run({ type: "bot.update", botId: "study", patch: { memoryFrom: [] } });
  const note = memoryNote(log.state(), "study", 0, DAY);
  expect(note).toContain("This replaces the memory you saw before");
  expect(note).not.toContain("School-only");
  log.close();
});
