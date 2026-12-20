import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Command, type Fact, TEAM } from "@chitti/core/protocol";
import { botTools } from "../bots/botTools.ts";
import { catchUp, seenNow } from "../bots/session.logic.ts";
import { contextItems } from "../calls/calls.logic.ts";
import { decide } from "../commands/commands.logic.ts";
import { openEventLog } from "../events/eventLog.ts";
import { memoryBlock, recall, taskMemory } from "./memory.logic.ts";
import { memoryTools } from "./memoryTools.ts";
import { NOTE_IDLE_MS } from "./notes.logic.ts";
import { createNoteTaker } from "./notes.ts";
import { createTidy } from "./tidy.ts";

const when = Date.UTC(2026, 2, 18, 18);
const result = "The Raleigh conference pass cost $749 for two days.";
function room(path = ":memory:") {
  const log = openEventLog(path, () => when);
  let n = 0;
  const id = () => `r${++n}`;
  function command(input: unknown) {
    log.append(...decide(log.state(), Command.parse(input), when, id));
  }
  for (const b of ["travel", "office"]) command({ type: "bot.create", id: b, about: "", apps: [] });
  let at = when;
  const say = (kind: "user" | "bot", text: string, privateToChat = false) => {
    const common = {
      id: id(),
      botId: "travel",
      text,
      at: ++at,
      ...(privateToChat ? { privateToChat: true as const } : {}),
    };
    log.append({
      type: "item.added",
      item: kind === "bot" ? { ...common, kind, harness: "claude" } : { ...common, kind },
    });
    return common;
  };
  say("bot", "Earlier work before the first scan.");
  const answers: unknown[] = [];
  const prompts: string[] = [];
  const take = createNoteTaker(
    log,
    async (prompt) => {
      prompts.push(prompt);
      return JSON.stringify(answers.shift());
    },
    id,
  );
  return { log, id, say, answers, take, prompts, command, later: () => at + NOTE_IDLE_MS };
}
async function lookup(log: ReturnType<typeof openEventLog>, botId: string, query: string, collection: string) {
  const t = memoryTools(log).find((t) => t.name === "recall")!;
  return t.run(t.input.parse({ query, collection }), { botId, signal: new AbortController().signal });
}

test("a completed report is dated, attributed, separate from standing memory and retrievable after restart", async () => {
  const folder = mkdtempSync(join(tmpdir(), "chitti-work-"));
  const path = join(folder, "e.sqlite");
  const { log, command, say, answers, take, prompts, later } = room(path);
  try {
    await take(when);
    const q = say("user", "Check the price of a two-day pass.");
    const reply = say("bot", `I checked. ${result}`);
    const other = say("bot", "The coast has several ferries.");
    const hidden = say("bot", "A private decision on conference travel.", true);
    const sensitive = say("bot", "The login code for the conference was printed on a separate page.");
    command({ type: "bot.update", botId: "office", patch: { memoryFrom: ["travel"] } });
    answers.push({
      facts: [],
      workLog: [
        { itemId: reply.id, quote: result },
        { itemId: reply.id, quote: result },
        { itemId: q.id, quote: q.text },
        { itemId: other.id, quote: "I completed an unrelated reservation." },
        { itemId: hidden.id, quote: hidden.text },
        { itemId: sensitive.id, quote: sensitive.text },
        { itemId: "absent", quote: result },
      ],
    });
    expect(await take(later())).toBe(1);
    expect(prompts[0]).toContain("workLog");
    expect(prompts[0]).not.toContain(hidden.text);
    expect(prompts[0]).not.toContain(sensitive.text);
    const rows = Object.values(log.state().facts);
    expect(rows).toHaveLength(1);
    const fact = rows[0]!;
    expect(fact).toMatchObject({
      scope: "travel",
      text: result,
      at: reply.at,
      source: "work log",
      workLog: { itemId: reply.id, at: reply.at },
    });
    expect(recall(log.state(), "travel", `[${fact.id}]`)).toEqual([fact]);
    expect(memoryBlock(log.state(), "travel")).not.toContain(result);
    expect(taskMemory(log.state(), "travel", "Renew my Raleigh conference pass")).toContain(result);
    expect(taskMemory(log.state(), "travel", "Book a ferry")).not.toContain(result);
    expect(taskMemory(log.state(), "travel", "Renew my Raleigh conference pass")).toContain("Historical");
    expect(taskMemory(log.state(), "office", "Raleigh conference")).not.toContain(result);
    expect(await lookup(log, "office", "Raleigh", "work")).not.toContain(result);
    expect(await lookup(log, "travel", "Raleigh", "facts")).not.toContain(result);
    expect(await lookup(log, "travel", "Raleigh", "work")).toContain(reply.id);
    expect(await lookup(log, "travel", "Raleigh", "work")).toContain("2026-03-18");
    expect(await lookup(log, "travel", "*", "work")).toContain(result);
    expect(await take(later() + NOTE_IDLE_MS)).toBe(0);
    expect(
      await createTidy(
        log,
        async () => {
          throw Error("Not a standing fact");
        },
        () => crypto.randomUUID(),
      )(),
    ).toBe(0);
    command({ type: "fact.add", text: "Always compare Raleigh conference pass options.", scope: TEAM });
    const reloaded = openEventLog(path, () => when);
    try {
      expect(await lookup(reloaded, "travel", "Raleigh", "work")).toContain(result);
      expect(await lookup(reloaded, "travel", "Raleigh", "work")).not.toContain("Always compare");
      expect(taskMemory(reloaded.state(), "travel", "Raleigh conference")).toContain("Always compare");
    } finally {
      reloaded.close();
    }
    command({ type: "fact.update", factId: fact.id, patch: { text: "The conference pass was $729." } });
    const edited = await lookup(log, "travel", "conference", "work");
    expect(edited).toContain("$729");
    expect(edited).not.toContain(result);
    expect(edited).not.toContain(`message ${reply.id}`);
    command({ type: "fact.remove", factId: fact.id });
    expect(taskMemory(log.state(), "travel", "conference pass")).not.toContain("$729");
    expect(await lookup(log, "travel", "*", "work")).not.toContain("$729");
  } finally {
    log.close();
    rmSync(folder, { recursive: true, force: true });
  }
});

test("a memory grant and revocation refresh an already running session even if no fact changed", () => {
  const { log, command } = room();
  command({ type: "fact.add", scope: "travel", text: "Front row conference seats." });
  const before = seenNow(log.state(), "office", when);
  command({ type: "bot.update", botId: "office", patch: { memoryFrom: ["travel"] } });
  expect(catchUp(log.state(), "office", before, when)).toContain("Front row conference seats.");
  const granted = seenNow(log.state(), "office", when);
  expect(catchUp(log.state(), "office", granted, when)).toBe("");
  command({ type: "bot.update", botId: "office", patch: { memoryFrom: [] } });
  const revoked = catchUp(log.state(), "office", granted, when);
  expect(revoked).toContain("Memory access changed");
  expect(revoked).not.toContain("Front row");
  expect(recall(log.state(), "office", "conference")).toEqual([]);
  expect(catchUp(log.state(), "office", seenNow(log.state(), "office", when), when)).toBe("");
  log.close();
});

test("a late note cannot replace a newer chat or revive work the user removed", async () => {
  const { log, id, say, take, command, later } = room();
  await take(when);
  say("user", "Check my conference pass.");
  const reply = say("bot", result);
  const response = JSON.stringify({ facts: [], workLog: [{ itemId: reply.id, quote: result }] });
  const stale = createNoteTaker(
    log,
    async () => {
      say("user", "Wait, I have an update.");
      return response;
    },
    id,
  );
  expect(await stale(later())).toBe(0);
  expect(Object.keys(log.state().facts)).toHaveLength(0);
  const fact: Fact = {
    id: id(),
    scope: "travel",
    text: result,
    source: "work log",
    at: reply.at,
    pinned: false,
    workLog: { at: reply.at, itemId: reply.id },
  };
  log.append({ type: "fact.added", fact });
  const late = createNoteTaker(
    log,
    async () => {
      command({ type: "fact.remove", factId: fact.id });
      return response;
    },
    id,
  );
  expect(await late(later())).toBe(0);
  expect(Object.keys(log.state().facts)).toHaveLength(0);
  log.close();
});

test("a bot resolves an exact source message and a recreated bot cannot recall the old chat", async () => {
  const { log, command, say } = room();
  const first = say("bot", result);
  say("bot", "The nearest station is downtown.");
  const lookup = botTools(log, {
    async work() {
      return "";
    },
    stopWork() {
      return "";
    },
  }).find((t) => t.name === "chat_history")!;
  const ask = (args: unknown) =>
    lookup.run(lookup.input.parse(args), { botId: "travel", signal: new AbortController().signal });
  const source = await ask({ item_id: first.id });
  expect(source).toContain(result);
  expect(source).not.toContain("downtown");
  command({ type: "bot.delete", botId: "travel" });
  command({ type: "bot.create", id: "travel", about: "", apps: [] });
  say("bot", "From the new bot.");
  expect(await ask({ item_id: first.id })).not.toContain(result);
  expect(await ask({})).toContain("From the new bot.");
  expect(await ask({})).not.toContain("downtown");
  log.close();
});

test("work log references are bounded, grounded, private, and distinct from current facts", async () => {
  const { log, command, take, say, later, answers } = room();
  await take(when);
  say("user", "Check my pass and last year's receipts.");
  const rejected = say("bot", "I cannot verify that the conference was paid.");
  const entries = [0, 1, 2, 3, 4].map((i) => say("bot", `The conference entry for track ${i} is listed at $249.`));
  answers.push({
    facts: [],
    workLog: [
      { itemId: rejected.id, quote: "the conference was paid." },
      ...entries.map((e) => ({ itemId: e.id, quote: e.text })),
    ],
  });
  expect(await take(later())).toBe(3);
  expect(await lookup(log, "travel", "*", "work")).not.toContain("conference was paid.");
  expect(taskMemory(log.state(), "travel", "conference entry").match(/Historical report/g)).toHaveLength(2);
  const item = Object.values(log.state().facts)[0]!;
  expect(recall(log.state(), "travel", "conference")).toEqual([]);
  command({ type: "fact.add", text: item.text, scope: "travel" });
  expect(recall(log.state(), "travel", "conference")).toHaveLength(1);
  command({ type: "bot.update", botId: "office", patch: { memoryFrom: ["travel"] } });
  const since = log.state().seq;
  command({ type: "fact.update", factId: item.id, patch: { pinned: true } });
  expect(contextItems(log.state(), "travel")[0]?.text).toContain("Past report from");
  expect(memoryBlock(log.state(), "travel")).toContain("Historical report");
  expect(memoryBlock(log.state(), "office")).not.toContain("Historical report");
  expect(catchUp(log.state(), "office", { ...seenNow(log.state(), "office", when), seq: since }, when)).not.toContain(
    "Historical report",
  );
  expect(await lookup(log, "office", `[${item.id}]`, "all")).not.toContain(item.text);
  command({ type: "bot.delete", botId: "travel" });
  expect(Object.values(log.state().facts)).toHaveLength(0);
  log.close();
});

test("other bots can update their facts while reports are being extracted", async () => {
  const { log, id, command, take, say, later } = room();
  await take(when);
  say("user", "Check my conference pass.");
  const reply = say("bot", result);
  const read = createNoteTaker(
    log,
    async () => {
      command({ type: "fact.add", scope: "office", text: "Office hours are from ten to four." });
      return JSON.stringify({ facts: [], workLog: [{ itemId: reply.id, quote: result }] });
    },
    id,
  );
  expect(await read(later())).toBe(1);
  expect(recall(log.state(), "travel", "*", 2, false, when, "work")[0]?.text).toBe(result);
  for (let i = 0; i < 45; i++) say("bot", "A private update.", true);
  const spoken = contextItems(log.state(), "travel").map((i) => i.text);
  expect(spoken).toContain(result);
  expect(spoken.join("\n")).not.toContain("private update");
  log.close();
});
