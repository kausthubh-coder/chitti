import { expect, test } from "bun:test";
import { TEAM } from "@chitti/core/protocol";
import { decide } from "../commands/commands.logic.ts";
import { openEventLog } from "../events/eventLog.ts";
import { createToolGateway } from "../tools/gateway.ts";
import { factsFor, memoryBlock, memoryNote, recall } from "./memory.logic.ts";
import { memoryTools } from "./memoryTools.ts";
import { createTidy } from "./tidy.ts";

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
  const block = memoryBlock(factsFor(log.state(), "study"));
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
  expect(memoryBlock(factsFor(log.state(), "inbox"))).toContain("Bot memory: your own facts");
  expect(memoryBlock([])).toContain("Nothing saved yet.");
  log.close();
});

test("global facts get 20 slots and own plus memoryFrom facts get 40, each pinned first then newest", () => {
  const { log, add } = fixture();
  const pinnedGlobal = add(TEAM, "Always ask before paying.", true, 1);
  const pinnedOwn = add("school", "Moodle uses Eastern time.", true, 1);
  for (let i = 0; i < 70; i++) {
    add(TEAM, `Global preference ${i}`, false, i + 2);
    add("school", `Course detail ${i}`, false, i + 2);
    add("inbox", `Private inbox detail ${i}`, true, i + 2);
  }
  const found = factsFor(log.state(), "study");
  const global = found.filter((f) => f.scope === TEAM);
  const own = found.filter((f) => f.scope === "school");
  expect(global).toHaveLength(20);
  expect(own).toHaveLength(40);
  expect(found.filter((f) => f.scope === "inbox")).toEqual([]);
  expect(global[0]!.id).toBe(pinnedGlobal);
  expect(global[1]!.text).toBe("Global preference 69");
  expect(global[19]!.text).toBe("Global preference 51");
  expect(own[0]!.id).toBe(pinnedOwn);
  expect(own[39]!.text).toBe("Course detail 31");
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

test("moving a fact keeps its id, source and date, rejects duplicates and drops tidy suggestions touching it", () => {
  const { log, add, run, id } = fixture();
  const factId = add("school", "Uses Eastern time", true, 7);
  const other = add("school", "Prefers concise answers");
  log.append({
    type: "tidy.proposed",
    proposal: { id: "p", kind: "merge", factIds: [factId, other], text: "Eastern, concise", reason: "", at: 1 },
  });
  expect(
    decide(log.state(), { type: "fact.update", factId, patch: { text: "Uses Eastern time", scope: "school" } }, 2, id),
  ).toEqual([]);
  run({ type: "fact.update", factId, patch: { pinned: false } });
  expect(Object.keys(log.state().tidy)).toEqual(["p"]);
  run({ type: "fact.update", factId, patch: { scope: TEAM } });
  expect(log.state().facts[factId]).toEqual({
    id: factId,
    scope: TEAM,
    text: "Uses Eastern time",
    pinned: false,
    at: 7,
    source: "he said it",
  });
  expect(log.state().tidy).toEqual({});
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
  expect(memoryNote(log.state(), "study", since)).toBe("");
  add("inbox", "Private inbox fact");
  expect(memoryNote(log.state(), "study", since)).toBe("");
  run({ type: "fact.update", factId, patch: { text: "New cutoff" } });
  expect(memoryNote(log.state(), "study", since)).toBe(
    `\n\nNew in memory since last turn (these replace earlier versions of the same ids):\n- [${factId}] New cutoff (scope: school; source: you edited it; date: 2026-10-24)`,
  );
  run({ type: "fact.update", factId, patch: { scope: "inbox" } });
  const globalId = add(TEAM, "Team fact");
  run({ type: "fact.remove", factId: globalId });
  expect(memoryNote(log.state(), "study", since)).toBe(
    [
      "",
      "",
      "New in memory since last turn (these replace earlier versions of the same ids):",
      `- [${globalId}] Removed from your memory; disregard it.`,
      `- [${factId}] Removed from your memory; disregard it.`,
    ].join("\n"),
  );
  expect(memoryNote(log.state(), "inbox", since)).toContain(`[${factId}] New cutoff (scope: inbox;`);
  expect(memoryNote(log.state(), "study", log.state().seq)).toBe("");
  log.close();
});

test("a note with more than 12 changes is a fresh memory snapshot instead", () => {
  const { log, add } = fixture();
  const since = log.state().seq;
  for (let i = 0; i < 13; i++) add(TEAM, `Rule number ${i}`);
  const note = memoryNote(log.state(), "school", since);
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
  expect(memoryNote(log.state(), "study", since)).toContain(`[${factId}] Removed from your memory; disregard it.`);
  expect(() => decide(log.state(), { type: "bot.create", id: TEAM, about: "", apps: [] }, 2, id)).toThrow("reserved");
  expect(() =>
    decide(log.state(), { type: "bot.create", id: "notes", about: "", apps: [], memoryFrom: ["school"] }, 2, id),
  ).toThrow("There's no bot");
  log.close();
});

test("bots save with an explicit scope, find facts with ids, and correct or forget only global and their own", async () => {
  const { log, id, add } = fixture();
  const gateway = createToolGateway("http://local", memoryTools(log, id));
  const endpoint = gateway.endpoint("study");
  async function call(name: string, args: unknown) {
    const response = await gateway.handle(
      new Request(endpoint.url, {
        method: "POST",
        headers: { authorization: `Bearer ${endpoint.token}`, "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
      }),
    );
    const { result } = (await response.json()) as { result: { isError: boolean; content: { text: string }[] } };
    return { error: result.isError, text: result.content[0]!.text };
  }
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

test("a tidy run drops suggestions about facts that changed while the model was thinking", async () => {
  const { log, id, add } = fixture();
  const a = add("school", "Old rule");
  const b = add("school", "Another rule");
  const tidy = createTidy(
    log,
    async () => {
      log.append(...decide(log.state(), { type: "fact.update", factId: a, patch: { scope: TEAM } }, 3, id));
      return JSON.stringify({
        proposals: [{ kind: "merge", factIds: [a, b], text: "Merged rule", reason: "shorter" }],
      });
    },
    id,
  );
  expect(await tidy()).toBe(0);
  expect(log.state().tidy).toEqual({});
  log.close();
});
