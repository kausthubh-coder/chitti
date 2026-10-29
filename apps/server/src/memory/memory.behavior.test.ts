import { expect, test } from "bun:test";
import { TEAM } from "@chitti/core/protocol";
import { decide } from "../commands/commands.logic.ts";
import { openEventLog } from "../events/eventLog.ts";
import { createToolGateway } from "../tools/gateway.ts";
import { factsFor, memoryBlock, memoryNote, recall } from "./memory.logic.ts";
import { memoryTools } from "./memoryTools.ts";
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

function toolsFor(log: ReturnType<typeof fixture>["log"], id: () => string, botId: string) {
  const gateway = createToolGateway("http://local", memoryTools(log, id));
  const endpoint = gateway.endpoint(botId);
  return async (name: string, args: unknown) => {
    const response = await gateway.handle(
      new Request(endpoint.url, {
        method: "POST",
        headers: { authorization: `Bearer ${endpoint.token}`, "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
      }),
    );
    const { result } = (await response.json()) as { result: { isError: boolean; content: { text: string }[] } };
    return { error: result.isError, text: result.content[0]!.text };
  };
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

test("bots save with an explicit scope, find facts with ids, and correct or forget only global and their own", async () => {
  const { log, id, add } = fixture();
  const call = toolsFor(log, id, "study");
  expect((await call("remember", { fact: "He prefers tea", source: "he said it" })).error).toBe(true);
  expect((await call("remember", { fact: "His code is 123456", source: "chat", scope: "global" })).text).toBe(
    "Not saved: facts can't hold codes, passwords or card numbers.",
  );
  const saved = await call("remember", { fact: "He prefers tea", source: "he said it", scope: "global" });
  const factId = /\[(.+?)\]/.exec(saved.text)![1]!;
  expect(saved.text).toBe(`Saved [${factId}] for every bot.`);
  expect((await call("remember", { fact: "he prefers tea.", source: "chat", scope: "bot" })).text).toBe(
    "Already remembered.",
  );
  const date = new Date().toISOString().slice(0, 10);
  expect((await call("recall", { query: "tea" })).text).toBe(
    `- [${factId}] He prefers tea (scope: global; source: he said it; date: ${date})`,
  );
  expect(
    (await call("update_memory", { factId, fact: "He prefers coffee", source: "corrected in chat", scope: "bot" }))
      .text,
  ).toBe(`Updated [${factId}].`);
  expect(log.state().facts[factId]).toMatchObject({
    scope: "study",
    text: "He prefers coffee",
    source: "corrected in chat",
  });
  const schoolId = add("school", "School cutoff");
  expect((await call("forget", { factId: schoolId })).text).toBe(
    "No such fact in global memory or yours. Facts from bots you read from are read-only.",
  );
  const pinned = add(TEAM, "Never pay without asking", true);
  expect((await call("forget", { factId: pinned })).text).toBe(
    "That fact is pinned by Kausthubh. Ask him before changing it.",
  );
  expect((await call("forget", { factId })).text).toBe(`Forgot [${factId}].`);
  expect(log.state().facts[factId]).toBeUndefined();
  const history = log
    .since(0)
    .filter(
      (e) =>
        (e.type === "fact.added" && e.fact.id === factId) ||
        ((e.type === "fact.updated" || e.type === "fact.removed") && e.factId === factId),
    );
  expect(history.map((e) => e.type)).toEqual(["fact.added", "fact.updated", "fact.removed"]);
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

test("a fact with an end date leaves the prompt after that day, but recall still finds it", async () => {
  const { log, id } = fixture();
  const call = toolsFor(log, id, "school");
  const saved = await call("remember", {
    fact: "ST 370 HW17 is due in WebAssign",
    source: "WebAssign",
    scope: "bot",
    until: "2026-10-26",
  });
  const factId = /\[(.+?)\]/.exec(saved.text)![1]!;
  const lastDay = new Date(2026, 9, 26, 22).getTime();
  const after = new Date(2026, 9, 27, 9).getTime();
  expect(log.state().facts[factId]!.until).toBe(new Date(2026, 9, 26, 23, 59, 59, 999).getTime());
  expect(memoryBlock(log.state(), "school", lastDay)).toContain(
    `- [${factId}] ST 370 HW17 is due in WebAssign (scope: school; source: WebAssign; date: ${new Date().toISOString().slice(0, 10)}; until: 2026-10-26)`,
  );
  expect(memoryBlock(log.state(), "school", after)).not.toContain(factId);
  expect(recall(log.state(), "school", "HW17").map((f) => f.id)).toEqual([factId]);
  await call("update_memory", {
    factId,
    fact: "ST 370 HW17 is due in WebAssign",
    source: "extension",
    until: "2026-10-30",
  });
  expect(memoryBlock(log.state(), "school", after)).toContain(factId);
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

test("bots never save or rewrite a rule about using AI; he still can from the Memory page", async () => {
  const { log, id, add } = fixture();
  const call = toolsFor(log, id, "school");
  const refused = "Not saved: memory doesn't keep rules or policies about using AI.";
  expect(
    (
      await call("remember", {
        fact: "ST 370 says no AI should be used on WebAssign homework",
        source: "ST 370 home",
        scope: "bot",
      })
    ).text,
  ).toBe(refused);
  const factId = add("school", "CSC 230 exams are on paper");
  expect(
    (
      await call("update_memory", {
        factId,
        fact: "CSC 230 exams are on paper and generative AI tools are prohibited",
        source: "syllabus",
      })
    ).text,
  ).toBe(refused);
  expect(Object.values(log.state().facts).map((f) => f.text)).toEqual(["CSC 230 exams are on paper"]);
  log.append(
    ...decide(
      log.state(),
      { type: "fact.add", scope: "school", text: "ChatGPT is allowed for CSC 281 brainstorming" },
      2,
      id,
    ),
  );
  expect(Object.values(log.state().facts).map((f) => f.text)).toEqual([
    "CSC 230 exams are on paper",
    "ChatGPT is allowed for CSC 281 brainstorming",
  ]);
  log.close();
});
