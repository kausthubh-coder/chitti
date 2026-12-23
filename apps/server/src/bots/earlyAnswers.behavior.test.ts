import { expect, onTestFinished, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Command } from "@chitti/core/protocol";
import { inOwnWords, openQuestions, questionOf, waitingOn } from "@chitti/core/questions.logic";
import { createChitti } from "../app.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";

const botId = "applier";

function fixture() {
  const home = mkdtempSync(join(tmpdir(), "chitti-early-"));
  const claude = new FakeHarness("claude", 1);
  const codex = new FakeHarness("codex", 1);
  const app = createChitti({
    home,
    toolsBaseUrl: "http://127.0.0.1:1",
    harnesses: { claude, codex },
  });
  const command = (cmd: Command) => app.dispatch(crypto.randomUUID(), Command.parse(cmd));
  command({ type: "bot.create", id: botId, apps: [], job: "" });
  const send = (text: string) => command({ type: "chat.send", botId, text });
  async function tool(name: string, args: object, helper?: string) {
    const { url, token } = app.gateway.endpoint(botId, helper ? "worker" : "manager", helper);
    const res = await app.gateway.handle(
      new Request(url, {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
      }),
    );
    const { result } = (await res.json()) as { result: { isError?: boolean; content: { text: string }[] } };
    return { text: result.content[0]!.text, failed: result.isError === true };
  }
  const open = () => Object.values(app.log.state().cards).filter((card) => card.status === "open");
  const queued = () => app.log.state().bots[botId]!.queue ?? [];
  async function working(harness = claude, start: () => unknown = () => send("Send the 12 applications")) {
    const started = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<"completed" | "failed" | void>();
    spyOn(harness, "run").mockImplementationOnce(async (_, emit) => {
      emit({ type: "session", session: "long-run" });
      started.resolve();
      const status = (await finish.promise) ?? "completed";
      return { session: "long-run", status, error: status === "failed" ? "It broke." : null };
    });
    await start();
    await started.promise;
    return finish;
  }
  const helping = () =>
    working(codex, async () => {
      await tool("work", { brief: "Fill in the first six applications" });
    });
  async function idle() {
    for (let i = 0; i < 400 && app.runner.isRunning(botId); i++) await Bun.sleep(5);
    expect(app.runner.isRunning(botId)).toBe(false);
  }
  onTestFinished(async () => {
    await app.close();
    rmSync(home, { recursive: true, force: true });
  });
  return { app, claude, codex, command, send, tool, open, queued, working, helping, idle };
}

const nonCompete = { question: "Have you signed a non-compete?", options: ["No, never", "Yes, one is active"] };

test("an answer he gives while the bot works reaches the bot in that same run, once", async () => {
  const f = fixture();
  const steer = spyOn(f.claude, "steer").mockResolvedValue(true);
  const finish = await f.working();
  await f.tool("ask_question", nonCompete);
  f.command({ type: "card.answer", botId, itemId: f.open()[0]!.id, answer: { type: "option", key: "A" } });
  await Bun.sleep(20);
  try {
    expect(steer.mock.calls.map(([, text]) => text)).toEqual([
      expect.stringContaining('On your question "Have you signed a non-compete?", Kausthubh picked A: No, never.'),
    ]);
  } finally {
    finish.resolve();
    await f.idle();
  }
  expect(f.queued()).toEqual([]);
  expect(f.claude.heard.join("\n")).not.toContain("non-compete");
});

test("an answer the running turn can't take is kept and starts the next one", async () => {
  const f = fixture();
  spyOn(f.claude, "steer").mockResolvedValue(false);
  const finish = await f.working();
  await f.tool("ask_question", nonCompete);
  f.command({ type: "card.answer", botId, itemId: f.open()[0]!.id, answer: { type: "option", key: "A" } });
  await Bun.sleep(20);
  expect(f.queued()).toHaveLength(1);
  finish.resolve();
  await f.idle();
  expect(f.claude.heard.filter((text) => text.includes("Kausthubh picked A: No, never."))).toHaveLength(1);
});

const asked = (f: ReturnType<typeof fixture>) =>
  openQuestions(f.app.log.state(), botId).map(({ card, waiter }) => [questionOf(card)!.prompt, waitingOn(waiter)]);

const reference = { question: "Who can be your reference?", decision_id: "reference" };

test("the same gap from several applications is one open question that lists everything waiting on it", async () => {
  const f = fixture();
  await f.tool("ask_question", { ...reference, waiting: ["Quill"] });
  await f.tool("ask_question", { ...nonCompete, waiting: ["Halden"] });
  await f.tool("ask_question", { ...reference, waiting: ["Ostra Labs", "Quill"] });
  expect(asked(f)).toEqual([
    ["Who can be your reference?", ["Quill", "Ostra Labs"]],
    ["Have you signed a non-compete?", ["Halden"]],
  ]);
});

test("a typed answer frees its own items and leaves the other question open", async () => {
  const f = fixture();
  await f.tool("ask_question", { ...reference, waiting: ["Quill", "Ostra Labs"] });
  await f.tool("ask_question", { ...nonCompete, waiting: ["Halden"] });
  const card = openQuestions(f.app.log.state(), botId)[0]!;
  const answer = inOwnWords("Rowan Vale, my lab lead");
  f.command({ type: "card.answer", botId, itemId: card.id, answer });
  await f.idle();
  expect(asked(f)).toEqual([[nonCompete.question, ["Halden"]]]);
  const heard = f.claude.heard.filter((text) => text.includes("Rowan Vale, my lab lead"));
  expect(heard).toHaveLength(1);
  expect(heard[0]).toContain("Quill and Ostra Labs");
  expect(heard[0]).not.toContain("Halden");
});

test("he can answer a question with options in his own words", async () => {
  const f = fixture();
  await f.tool("ask_question", nonCompete);
  const answer = inOwnWords("One, but it ended in May");
  f.command({ type: "card.answer", botId, itemId: f.open()[0]!.id, answer });
  await f.idle();
  expect(f.open()).toEqual([]);
  expect(f.claude.heard.join("\n")).toContain("One, but it ended in May");
});

const plan = (label: string) => ({
  title: "Your profile",
  blocks: [{ type: "toggle", id: "rest", label, required: true }],
});

test("one switch can't hold a list of changes, so what he asked for never hangs on the bot's own ideas", async () => {
  const f = fixture();
  const bundle =
    "Also make the rest: a new headline, no project dates, fewer skills, a new order for the featured part, a link";
  const refused = await f.tool("show_card", plan(bundle));
  expect(refused.failed).toBe(true);
  expect(refused.text).toContain("one change");
  expect(f.open()).toEqual([]);
  expect((await f.tool("show_card", plan("Shorten the headline"))).failed).toBe(false);
  expect(f.open()).toHaveLength(1);
});

test("a question he closed is still known when he writes again, until he answers it", async () => {
  const f = fixture();
  await f.tool("ask_question", { ...reference, waiting: ["Quill"] });
  f.command({ type: "card.answer", botId, itemId: f.open()[0]!.id, answer: { type: "dismissed" } });
  await f.idle();
  f.command({ type: "chat.send", botId, text: "How is Quill going?" });
  await f.idle();
  expect(f.claude.heard.at(-1)).toContain('Left open: "Who can be your reference?" (Quill)');
  await f.tool("ask_question", { ...reference, waiting: ["Quill"] });
  f.command({ type: "card.answer", botId, itemId: f.open()[0]!.id, answer: inOwnWords("Rowan Vale") });
  await f.idle();
  f.command({ type: "chat.send", botId, text: "Thanks" });
  await f.idle();
  expect(f.claude.heard.at(-1)).not.toContain("Left open");
});

test("a helper's question frees its work while it runs, and the manager knows the helper has the answer", async () => {
  const f = fixture();
  const manager = spyOn(f.claude, "steer").mockResolvedValue(true);
  const helper = spyOn(f.codex, "steer").mockResolvedValue(true);
  const managerDone = await f.working();
  const helperDone = await f.helping();
  await f.tool("ask_question", { ...reference, waiting: ["Quill"] }, "sol");
  f.command({ type: "card.answer", botId, itemId: f.open()[0]!.id, answer: inOwnWords("Rowan Vale") });
  await Bun.sleep(20);
  helperDone.resolve();
  managerDone.resolve();
  await f.idle();
  const toHelper = helper.mock.calls.map(([, text]) => text);
  expect(toHelper).toEqual([expect.stringContaining("Kausthubh answered: Rowan Vale")]);
  const toManager = manager.mock.calls.map(([, text]) => text).filter((text) => text.includes("Rowan Vale"));
  expect(toManager).toEqual([expect.stringContaining("Sol asked this, is still working and got the answer too.")]);
});

test("when the helper that asked is done, the manager gets the answer", async () => {
  const f = fixture();
  const helper = spyOn(f.codex, "steer");
  const managerDone = await f.working();
  const helperDone = await f.helping();
  await f.tool("ask_question", { ...reference, waiting: ["Quill"] }, "sol");
  helperDone.resolve();
  managerDone.resolve();
  await f.idle();
  f.command({ type: "card.answer", botId, itemId: f.open()[0]!.id, answer: inOwnWords("Rowan Vale") });
  await f.idle();
  expect(helper).not.toHaveBeenCalled();
  const heard = f.claude.heard.filter((text) => text.includes("Kausthubh answered: Rowan Vale"));
  expect(heard).toHaveLength(1);
  expect(heard[0]).not.toContain("got the answer too");
});

const approval = {
  action: "submit",
  title: "Submit the application to Quill?",
  site: "https://quill.example/apply",
  details: [{ label: "Name", value: "Rowan Vale" }],
};

test("HandlesAnswerOnce: after a failed run his answer to a question comes again, his yes to an action doesn't", async () => {
  const f = fixture();
  spyOn(f.claude, "steer").mockResolvedValue(true);
  const finish = await f.working();
  await f.tool("confirm_action", approval);
  await f.tool("ask_question", { ...reference, waiting: ["Quill"] });
  const [yes, question] = f.open();
  f.command({ type: "card.answer", botId, itemId: yes!.id, answer: { type: "approve" } });
  f.command({ type: "card.answer", botId, itemId: question!.id, answer: inOwnWords("Rowan Vale") });
  await Bun.sleep(20);
  expect(f.queued().map(({ answerId }) => answerId)).toEqual([`card:${yes!.id}`, `card:${question!.id}`]);
  finish.resolve("failed");
  await f.idle();
  expect(f.queued()).toEqual([]);
  const heard = [...f.claude.heard, ...f.codex.heard];
  expect(heard.filter((text) => text.includes("Kausthubh answered: Rowan Vale"))).toHaveLength(1);
  expect(heard.filter((text) => text.includes("Submit the application to Quill?"))).toEqual([]);
});

test("a phone number is part of a normal answer, a password isn't", async () => {
  const f = fixture();
  await f.tool("ask_question", { ...reference, waiting: ["Quill"] });
  const { id: itemId } = f.open()[0]!;
  const say = (text: string) => f.command({ type: "card.answer", botId, itemId, answer: inOwnWords(text) });
  expect(say("my password is Tr0ub4dor&3").ok).toBe(false);
  expect(say("Mina Ortiz, supervisor, +1 919 555 0142, mina@example.test").ok).toBe(true);
  await f.idle();
});
