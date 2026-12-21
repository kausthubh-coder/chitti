import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CHAT_ORIGIN } from "@chitti/core/protocol";
import { assignmentContext } from "../bots/instructions.logic.ts";
import { decide } from "../commands/commands.logic.ts";
import { openEventLog } from "../events/eventLog.ts";
import { memoryTools } from "../memory/memoryTools.ts";
import { createToolGateway } from "../tools/gateway.ts";
import { toolRun } from "../tools/runContext.ts";
import { createApprovals } from "../approvals/approvals.ts";
import { createCards } from "./cards.ts";

const botId = "school";
function fixture() {
  const home = mkdtempSync(join(tmpdir(), "chitti-decisions-"));
  const path = join(home, "events.sqlite");
  let log = openEventLog(path);
  log.append(
    ...decide(log.state(), { type: "bot.create", id: botId, about: "", apps: [] }, Date.now(), () =>
      crypto.randomUUID(),
    ),
  );
  const gateway = createToolGateway("http://localhost", [
    ...createCards(log, () => crypto.randomUUID()).tools,
    ...memoryTools(log),
  ]);
  async function tool(name: string, args: object, worker?: string) {
    const { url, token } = gateway.endpoint(botId, "worker", worker);
    const result = await gateway.handle(
      new Request(url, {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
      }),
    );
    const { result: reply } = await result.json();
    expect(reply.isError).toBe(false);
    return reply.content[0].text as string;
  }
  return {
    log,
    tool,
    reopen() {
      log.close();
      log = openEventLog(path);
      return log;
    },
    [Symbol.dispose]() {
      log.close();
      rmSync(home, { recursive: true, force: true });
    },
  };
}

test("AmbiguousReplyKeepsChoices: same title with different choices survives an unrelated chat message", async () => {
  using f = fixture();
  for (const options of [
    ["Biology Monday", "Biology Tuesday"],
    ["Chemistry Monday", "Chemistry Friday"],
  ])
    await f.tool("ask_question", { question: "Which lab?", options });
  f.log.append(
    ...decide(f.log.state(), { type: "chat.send", botId, text: "When do these start?" }, Date.now(), () =>
      crypto.randomUUID(),
    ),
  );
  expect(Object.values(f.log.state().cards).map((c) => c.status)).toEqual(["open", "open"]);
});

test("revising one worker's decision preserves the other assignment and routes its answer after restart", async () => {
  using f = fixture();
  const ask = (worker: string, options = ["Monday", "Friday"]) =>
    f.tool("ask_question", { decision_id: "session", question: "Which lab?", options }, worker);
  for (const [worker, task] of [
    ["sol", "Biology"],
    ["sol-2", "Chemistry"],
  ] as const) {
    f.log.append({ type: "work.started", botId, workId: task, worker, task });
    await ask(worker);
  }
  f.log.append({ type: "work.updated", botId, workId: "Biology", update: "Only afternoon labs" });
  await ask("sol", ["Monday afternoon", "Tuesday afternoon"]);
  f.log.append({
    type: "work.ended",
    botId,
    workId: "Chemistry",
    status: "completed",
    report: "Both slots available per timetable.",
  });
  const log = f.reopen();
  const cards = Object.values(log.state().cards);
  expect(cards.map((c) => c.status)).toEqual(["superseded", "open", "open"]);
  const context = assignmentContext(log.state(), botId);
  expect(context).toContain("Only afternoon labs");
  expect(context).toContain("Both slots available per timetable.");
  expect(context).not.toContain(cards[0]!.id);
  expect(context).toContain(cards[1]!.id);
  const pick = () =>
    decide(
      log.state(),
      { type: "card.answer", botId, itemId: cards[2]!.id, answer: { type: "option", key: "B" } },
      Date.now(),
      () => crypto.randomUUID(),
    );
  for (let i = 0; i < 2; i++) expect(log.commit("pick", pick).ok).toBe(true);
  expect(log.state().bots.school?.queue?.map((q) => q.text)).toEqual([
    '[Assignment Biology, revision 1, worker sol] On your question "Which lab?", Kausthubh picked B: Tuesday afternoon.',
  ]);
  expect(log.state().cards[cards[1]!.id]?.status).toBe("open");
});

test("recall favors active matches and marks expired facts even in a historical search", async () => {
  using f = fixture();
  for (const [id, text, until] of [
    ["old", "Biology lab room A", 1],
    ["new", "Biology lab meets in B", undefined],
  ] as const)
    f.log.append({
      type: "fact.added",
      fact: { id, text, scope: botId, source: "Schedule", pinned: false, at: 0, until },
    });
  const query = "Biology lab room";
  expect(await f.tool("recall", { query })).toStartWith("- [new] Biology lab meets in B");
  const history = await f.tool("recall", { query, history: true });
  expect(history).toStartWith("- [old] Biology lab room A");
  expect(history.split("\n")[0]).toEndWith("[Expired. Historical only.]");
});

for (const change of ["stopped", "reassigned", "revised", "unchanged"] as const) {
  test(`a late approval cannot transfer to another worker assignment after it is ${change}`, async () => {
    using f = fixture();
    const { log } = f;
    const begin = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    const cards = createCards(log, () => crypto.randomUUID());
    const { tool } = createApprovals({
      log,
      cards,
      newId: () => crypto.randomUUID(),
      botsHome: "/nonexistent",
      shoot: async () => {
        begin.resolve();
        await finish.promise;
        return null;
      },
    });
    const worker = "sol";
    const workId = "first";
    log.append({ type: "work.started", botId, workId, worker, task: "Check the booking" });
    const input = tool.input.parse({
      action: "submit",
      title: "Save change?",
      site: "https://example.test/booking",
    });
    const asked = new AbortController();
    const pending = toolRun.run({ botId, worker, origin: CHAT_ORIGIN }, () =>
      tool.run(input, { botId, signal: asked.signal }),
    );
    await begin.promise;
    if (change === "stopped") log.append({ type: "work.stopping", botId, workId, revision: 0 });
    if (change === "revised") log.append({ type: "work.updated", botId, workId, update: "Only compare." });
    if (change === "reassigned")
      log.append(
        { type: "work.ended", botId, workId, status: "interrupted" },
        { type: "work.started", botId, workId: "second", worker, task: "Check another booking" },
      );
    finish.resolve();
    if (change === "unchanged") {
      await Bun.sleep(0);
      expect(Object.values(log.state().cards)[0]?.status).toBe("open");
      asked.abort();
      await pending;
    } else {
      await expect(pending).rejects.toThrow("assignment");
      expect(Object.keys(log.state().cards)).toEqual([]);
    }
  });
}
