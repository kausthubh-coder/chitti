import { expect, onTestFinished, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Command } from "@chitti/core/protocol";
import { createChitti } from "../app.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import type { HarnessEvent, TurnRequest, TurnResult } from "../harness/harness.ts";

type Call = { session: string; fresh: boolean; text: string };
type Act = (request: TurnRequest) => Promise<string>;

class Scripted extends FakeHarness {
  readonly calls: Call[] = [];
  out = false;
  act: Act = async () => "Done.";
  private sessions = 0;
  override async run(request: TurnRequest, emit: (event: HarnessEvent) => void): Promise<TurnResult> {
    const session = request.session ?? `${this.name}-${++this.sessions}`;
    this.calls.push({ session, fresh: !request.session, text: request.text });
    if (this.out) return { session, status: "failed", error: "You've hit your usage limit" };
    if (!request.session) emit({ type: "session", session });
    emit({ type: "accepted" });
    const stopped = new Promise<null>((resolve) => request.signal.addEventListener("abort", () => resolve(null)));
    const text = await Promise.race([this.act(request), stopped]);
    if (text === null) return { session, status: "interrupted", error: null };
    emit({ type: "text", itemId: "said", text, done: true });
    return { session, status: "completed", error: null };
  }
}

function start() {
  const home = mkdtempSync(join(tmpdir(), "chitti-routines-"));
  const claude = new Scripted("claude", 1);
  const codex = new Scripted("codex", 1);
  const app = createChitti({ home, toolsBaseUrl: "http://127.0.0.1:1", manager: "opus", harnesses: { claude, codex } });
  onTestFinished(async () => {
    await app.close();
    rmSync(home, { recursive: true, force: true });
  });
  const command = (given: unknown) =>
    expect(app.dispatch(crypto.randomUUID(), Command.parse(given))).toMatchObject({ ok: true });
  command({ type: "bot.create", id: "school", job: "Track my classes.", apps: [] });
  command({
    type: "routine.add",
    botId: "school",
    title: "Grades",
    prompt: "Check Moodle for new grades.",
    schedule: { kind: "weekly", time: "08:00", days: [1] },
  });
  const routineId = Object.keys(app.log.state().routines)[0]!;
  const until = async (check: () => boolean, what: string) => {
    for (let i = 0; i < 600 && !check(); i++) await Bun.sleep(5);
    if (!check()) throw new Error(`timed out waiting for ${what}`);
  };
  const idle = () => until(() => !app.runner.isRunning("school") && !app.log.state().bots.school!.queue, "the bot");
  return {
    app,
    claude,
    codex,
    routineId,
    command,
    until,
    idle,
    run: () => command({ type: "routine.run", routineId }),
    say: (text: string) => command({ type: "chat.send", botId: "school", text }),
    posted: () =>
      app.log
        .state()
        .bots.school!.items.flatMap((item) =>
          item.kind === "bot" ? [{ text: item.text, ...(item.routine ? { routine: item.routine } : {}) }] : [],
        ),
    outcomes: () => app.routineHistory.list(routineId, null).runs.map((run) => run.outcome?.status),
  };
}

async function askForAppeal(app: ReturnType<typeof createChitti>) {
  const { url, token } = app.gateway.endpoint("school", "manager");
  const response = await app.gateway.handle(
    new Request(url, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "ask_question",
          arguments: { question: "Send the grade appeal?", options: ["Yes", "No"], decision_id: "appeal" },
        },
      }),
    }),
  );
  expect(((await response.json()) as { error?: unknown }).error).toBeUndefined();
  return "[quiet]";
}

const isRoutine = (request: TurnRequest) => request.text.includes("Check Moodle for new grades.");

test("each run gets its own session with what the routine told him before, and none of the chat", async () => {
  const t = start();
  let grade = 90;
  t.claude.act = async (request) => (isRoutine(request) ? `Biology is at ${++grade}%.` : "Noted.");
  t.say("I'm dropping chemistry");
  await t.idle();
  t.run();
  await t.idle();
  t.run();
  await t.idle();

  const [chat, first, second] = t.claude.calls;
  expect(t.claude.calls).toHaveLength(3);
  expect(new Set(t.claude.calls.map((call) => call.session)).size).toBe(3);
  expect(first!.text).not.toContain("chemistry");
  expect(first!.text).not.toContain("Biology is at");
  expect(second!.text).toContain("Biology is at 91%.");
  expect(second!.text).not.toContain("Noted.");
  expect(t.posted()).toEqual([
    { text: "Noted." },
    { text: "Biology is at 91%.", routine: "Grades" },
    { text: "Biology is at 92%.", routine: "Grades" },
  ]);

  t.say("thanks");
  await t.idle();
  const thanks = t.claude.calls[3]!;
  expect(thanks.session).toBe(chat!.session);
  expect(thanks.text).toContain('Routine "Grades": Biology is at 91%.');
  expect(thanks.text).toContain('Routine "Grades": Biology is at 92%.');
  t.say("one more thing");
  await t.idle();
  expect(t.claude.calls[4]!.text).not.toContain("Biology is at");
});

test("when he writes during a run, he is answered first in the chat's session and the run then finishes in its own", async () => {
  const t = start();
  let tries = 0;
  t.claude.act = async (request) => {
    if (!isRoutine(request)) return "It's at 3 pm.";
    if (++tries === 1) await new Promise(() => {});
    return "Biology is at 91%.";
  };
  t.run();
  await t.until(() => t.claude.calls.length === 1, "the run to start");
  t.say("when is my exam?");
  await t.idle();

  const [begun, chat, resumed] = t.claude.calls;
  expect(t.claude.calls).toHaveLength(3);
  expect(chat!.text).toContain("when is my exam?");
  expect(chat!.session).not.toBe(begun!.session);
  expect(resumed!.session).toBe(begun!.session);
  expect(resumed!.text).toContain("Do not repeat actions that already succeeded.");
  expect(t.posted()).toEqual([{ text: "It's at 3 pm." }, { text: "Biology is at 91%.", routine: "Grades" }]);
  expect(t.outcomes()).toEqual(["done"]);
});

test("stopping the bot while it answers him ends the run it set aside", async () => {
  const t = start();
  t.claude.act = () => new Promise(() => {});
  t.run();
  await t.until(() => t.claude.calls.length === 1, "the run to start");
  t.say("wait");
  await t.until(() => t.claude.calls.length === 2, "his message to be read");
  t.command({ type: "turn.stop", botId: "school" });
  await t.idle();
  expect(t.claude.calls).toHaveLength(2);
  expect(t.outcomes()).toEqual(["skipped"]);
});

test("a routine's notes before [quiet] stay out of the chat, but what it says to his answer is posted", async () => {
  const t = start();
  t.claude.run = async (request, emit) => {
    t.claude.calls.push({ session: "grades", fresh: !request.session, text: request.text });
    emit({ type: "session", session: "grades" });
    emit({ type: "accepted" });
    const text = isRoutine(request) ? "Now the appeal card." : "I'm sending the appeal.";
    emit({ type: "text", itemId: "note", text, done: true });
    if (isRoutine(request)) await askForAppeal(t.app);
    emit({ type: "text", itemId: "end", text: "[quiet]", done: true });
    return { session: "grades", status: "completed", error: null };
  };
  t.run();
  await t.idle();
  expect(t.posted()).toEqual([]);
  const card = t.app.log.state().bots.school!.items.find((item) => item.kind === "card")!;
  t.command({ type: "card.answer", botId: "school", itemId: card.id, answer: { type: "option", key: "A" } });
  await t.until(() => t.claude.calls.length === 2, "his answer to be read");
  await t.idle();
  expect(t.posted()).toEqual([{ text: "I'm sending the appeal.", routine: "Grades" }]);
});

test("his tap on a card a routine posted goes back to that run's session, and the chat's session hears about it", async () => {
  const t = start();
  t.claude.act = async (request) =>
    isRoutine(request) ? askForAppeal(t.app) : request.text.includes("Yes") ? "I'm on the appeal." : "Hello.";
  t.say("hi");
  await t.idle();
  t.run();
  await t.idle();
  const card = Object.values(t.app.log.state().cards).find((c) => c.status === "open")!;
  t.command({ type: "card.answer", botId: "school", itemId: card.id, answer: { type: "option", key: "A" } });
  await t.idle();
  t.say("hello again");
  await t.idle();

  const [chat, run, answered, again] = t.claude.calls;
  expect(t.claude.calls).toHaveLength(4);
  expect(answered!.session).toBe(run!.session);
  expect(again!.session).toBe(chat!.session);
  expect(again!.text).toContain('Card "Send the grade appeal?", answered');
  expect(again!.text).toContain('Routine "Grades": I\'m on the appeal.');
  expect(t.posted()).toEqual([
    { text: "Hello." },
    { text: "I'm on the appeal.", routine: "Grades" },
    { text: "Hello." },
  ]);
});

test("a message he types right after a routine's question goes to that run's session", async () => {
  const t = start();
  t.claude.act = async (request) => (isRoutine(request) ? askForAppeal(t.app) : "I'll hold it.");
  t.run();
  await t.idle();
  t.say("not before Friday");
  await t.idle();
  const [run, answered] = t.claude.calls;
  expect(t.claude.calls).toHaveLength(2);
  expect(answered!.session).toBe(run!.session);
  expect(answered!.text).toContain("not before Friday");
});

test("a run whose login runs out continues on the other login, never in an older run's session", async () => {
  const t = start();
  t.run();
  await t.idle();
  t.claude.out = true;
  t.run();
  await t.idle();
  expect(t.claude.calls.map((call) => call.fresh)).toEqual([true, true]);
  expect(t.codex.calls).toHaveLength(1);
  expect(t.codex.calls[0]!.text).toContain("Check Moodle for new grades.");
  expect(t.codex.calls[0]!.text).toContain("Done.");
  expect(t.outcomes()).toEqual(["done", "done"]);
  t.run();
  await t.idle();
  expect(t.codex.calls[1]).toMatchObject({ fresh: true });
});

test("removing a routine forgets its session", async () => {
  const t = start();
  t.run();
  await t.idle();
  expect(Object.keys(t.app.log.state().bots.school!.threads ?? {})).toEqual([`routine:${t.routineId}`]);
  t.command({ type: "routine.remove", routineId: t.routineId });
  expect(t.app.log.state().bots.school!.threads).toBeUndefined();
});

test("writing during a routine keeps its unfinished notes out of the chat", async () => {
  const t = start();
  const writing = Promise.withResolvers<void>();
  let tries = 0;
  const run = t.claude.run.bind(t.claude);
  t.claude.act = async (request) => (isRoutine(request) ? "Biology is at 91%." : "It's at 3 pm.");
  t.claude.run = async (request, emit) => {
    if (!isRoutine(request) || ++tries > 1) return run(request, emit);
    emit({ type: "session", session: "grades" });
    emit({ type: "accepted" });
    emit({ type: "text", itemId: "notes", text: "Checking the grade list. Looking at", done: false });
    writing.resolve();
    await new Promise<void>((resolve) => request.signal.addEventListener("abort", () => resolve()));
    return { session: "grades", status: "interrupted", error: null };
  };

  t.run();
  await writing.promise;
  t.say("when is my exam?");
  await t.idle();

  expect(t.posted()).toEqual([{ text: "It's at 3 pm." }, { text: "Biology is at 91%.", routine: "Grades" }]);
});
