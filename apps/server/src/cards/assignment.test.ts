import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CHAT_ORIGIN } from "@chitti/core/protocol";
import { z } from "zod";
import { createApprovals } from "../approvals/approvals.ts";
import { testPermissions } from "../approvals/testPermissions.ts";
import { openWork } from "../bots/record.logic.ts";
import { decide } from "../commands/commands.logic.ts";
import { openEventLog } from "../events/eventLog.ts";
import { createToolGateway, defineTool, type ToolRole } from "../tools/gateway.ts";
import { toolRun } from "../tools/runContext.ts";
import {
  APPROVAL_ASKED,
  APPROVAL_SHOWN,
  ASKED,
  CARD_ASKED,
  createCards,
  HELPER_ASKED,
  HELPER_QUESTION,
} from "./cards.ts";

const botId = "school";
function fixture() {
  const home = mkdtempSync(join(tmpdir(), "chitti-decisions-"));
  const path = join(home, "events.sqlite");
  let log = openEventLog(path);
  log.append(
    ...decide(log.state(), { type: "bot.create", id: botId, job: "", apps: [] }, Date.now(), () => crypto.randomUUID()),
  );
  const newId = () => crypto.randomUUID();
  const cards = createCards(log, newId);
  const approvals = createApprovals({
    permissions: testPermissions(log),
    log,
    cards,
    newId,
    botsHome: home,
    shoot: async () => null,
  });
  const buy = defineTool({
    name: "buy",
    description: "Buys it",
    input: z.object({}),
    run: async (_, ctx) => {
      const card = {
        type: "approval",
        action: "pay",
        title: "Buy it?",
        rows: [],
        confirm: "Buy",
        decline: "No",
      } as const;
      return cards.askApproval(ctx, botId, { ...card, rows: [] }, "it")!;
    },
  });
  const gateway = createToolGateway("http://localhost", [...cards.tools, approvals.tool, buy]);
  async function tool(name: string, args: object, worker?: string, role: ToolRole = "worker") {
    const { url, token } = gateway.endpoint(botId, role, worker);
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

test("a helper that shows him a card is told to report, and only the manager may end with [quiet]", async () => {
  using f = fixture();
  f.log.append({ type: "work.started", botId, workId: "Biology", worker: "opus", task: "Biology" });
  const submit = { action: "submit", title: "Send the lab form?", site: "https://school.test/lab", details: [] };
  const form = { title: "Lab day", blocks: [{ type: "date_input", id: "day", label: "Day" }] };
  for (const [tool, args, managerReply, helperReply] of [
    ["ask_question", { question: "Which lab?", options: ["Monday", "Friday"] }, ASKED, HELPER_QUESTION],
    ["show_card", form, CARD_ASKED, HELPER_QUESTION],
    ["confirm_action", { ...submit, details: [{ label: "Lab", value: "Monday" }] }, APPROVAL_ASKED, HELPER_ASKED],
    ["buy", {}, APPROVAL_SHOWN, HELPER_ASKED],
  ] as const) {
    expect(await f.tool(tool, args, "opus")).toBe(helperReply);
    expect(await f.tool(tool, args, undefined, "manager")).toBe(managerReply);
  }
  expect(HELPER_ASKED + HELPER_QUESTION).not.toContain("[quiet]");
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
  expect(openWork(log.state(), botId)).toEqual([
    "- Sol is working on: Biology",
    ...cards.slice(1).map(() => '- Your card "Which lab?" waits for his answer.'),
  ]);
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

for (const change of ["stopped", "reassigned", "revised", "unchanged"] as const) {
  test(`a late approval cannot transfer to another worker assignment after it is ${change}`, async () => {
    using f = fixture();
    const { log } = f;
    const begin = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    const { tool } = createApprovals({
      permissions: testPermissions(log),
      log,
      cards: createCards(log, () => crypto.randomUUID()),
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
    const pending = toolRun.run({ botId, worker, origin: CHAT_ORIGIN }, () =>
      tool.run(input, { botId, signal: new AbortController().signal }),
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
      await pending;
      expect(Object.values(log.state().cards)[0]?.waiter).toMatchObject({ worker, workId, revision: 0 });
    } else {
      await expect(pending).rejects.toThrow("assignment");
      expect(Object.keys(log.state().cards)).toEqual([]);
    }
  });
}
