import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChatItemOf } from "@chitti/core/protocol";
import { createChitti } from "../app.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import type { HarnessEvent, TurnRequest, TurnResult } from "../harness/harness.ts";
import { SILENT_MS } from "./silence.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const TRIED_AGAIN = "Heard nothing from the model for 10 minutes, so tried again";
const STOPPED = "The model stopped responding twice, so I stopped. Check what's already done, then tell me to go on.";
const DO_NOT_REPEAT = "Do not repeat actions that already succeeded.";

const homes: string[] = [];
const apps: ReturnType<typeof createChitti>[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.close();
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

function handClock() {
  let now = 0;
  const timers = new Set<{ at: number; run: () => void }>();
  const runDue = () => {
    for (const timer of [...timers]) if (timer.at <= now && timers.delete(timer)) timer.run();
  };
  return {
    now: () => now,
    after(ms: number, run: () => void) {
      const timer = { at: now + ms, run };
      timers.add(timer);
      return () => void timers.delete(timer);
    },
    pass(ms: number) {
      for (const end = now + ms; now < end; ) {
        now = Math.min(end, ...[...timers].map(({ at }) => at));
        runDue();
      }
    },
    macSleeps(ms: number) {
      now += ms;
      runDue();
    },
    waiting: () => timers.size,
  };
}

type Turn = (request: TurnRequest, emit: (event: HarnessEvent) => void) => Promise<string | null>;

class Scripted extends FakeHarness {
  readonly requests: TurnRequest[] = [];
  readonly turns: Turn[] = [];
  override async run(request: TurnRequest, emit: (event: HarnessEvent) => void): Promise<TurnResult> {
    this.requests.push(request);
    const session = request.session ?? `${this.name}-session-${this.requests.length}`;
    if (!request.session) emit({ type: "session", session });
    const turn = this.turns.shift();
    if (!turn) throw new Error("An extra turn started");
    const text = await turn(request, emit);
    if (text === null) return { session, status: "interrupted", error: null };
    emit({ type: "text", itemId: text, text, done: true });
    return { session, status: "completed", error: null };
  }
}

const step = (emit: (event: HarnessEvent) => void, title: string) =>
  emit({ type: "step", itemId: title, step: { kind: "tool", title } });
const cut = (signal: AbortSignal) =>
  new Promise<null>((resolve) => {
    if (signal.aborted) resolve(null);
    signal.addEventListener("abort", () => resolve(null), { once: true });
  });
const goesSilent: Turn = (request, emit) => {
  step(emit, "Opened the page");
  return cut(request.signal);
};
const says =
  (text: string): Turn =>
  async () =>
    text;

function boot() {
  const home = mkdtempSync(join(tmpdir(), "chitti-silence-"));
  homes.push(home);
  const clock = handClock();
  const claude = new Scripted("claude");
  const codex = new Scripted("codex");
  const lines: string[] = [];
  const app = createChitti({
    home,
    toolsBaseUrl: "http://127.0.0.1:1",
    harnesses: { claude, codex },
    holdReportsMs: 5,
    answerRetryMs: 5,
    silenceClock: clock,
    report: (line) => lines.push(line),
  });
  apps.push(app);
  const send = (command: Parameters<typeof app.dispatch>[1]) =>
    expect(app.dispatch(crypto.randomUUID(), command)).toMatchObject({ ok: true });
  send({ type: "bot.create", id: "career", job: "", apps: [] });
  const bot = () => app.log.state().bots.career!;
  const items = <K extends "bot" | "error" | "steps">(kind: K) =>
    bot().items.filter((item): item is ChatItemOf<K> => item.kind === kind);
  return {
    app,
    home,
    clock,
    claude,
    codex,
    lines,
    send,
    bot,
    items,
    cards: () => Object.values(app.log.state().cards),
    say: (text: string) => send({ type: "chat.send", botId: "career", text }),
    steps: () => items("steps").flatMap(({ steps }) => steps.map(({ title }) => title)),
    idle: () => until(() => !bot().turn && !bot().queue?.length, "the bot to be idle"),
    async call(request: TurnRequest, name: string, args: object) {
      const id = crypto.randomUUID();
      if (!(await request.calls!.start(id, name))) return null;
      const response = await app.gateway.handle(
        new Request(request.tools.url, {
          method: "POST",
          headers: { authorization: `Bearer ${request.tools.token}` },
          body: JSON.stringify({ id: 1, method: "tools/call", params: { name, arguments: args } }),
          signal: request.signal,
        }),
      );
      const body = (await response.json()) as { result: { content: { text: string }[] } };
      request.calls!.ended(id);
      return body.result.content[0]!.text;
    },
  };
}

async function until(check: () => unknown, what: string) {
  for (const deadline = Date.now() + 4000; !check(); await Bun.sleep(2))
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
}

test("a model that goes silent is noticed after ten minutes and the same session goes on once", async () => {
  const chat = boot();
  chat.claude.turns.push(goesSilent, says("Both forms are in."));
  chat.say("Fill in the two forms");
  await until(() => chat.steps().length, "the first step");
  chat.clock.pass(SILENT_MS - MINUTE);
  expect(chat.claude.requests[0]!.signal.aborted).toBe(false);
  chat.clock.pass(MINUTE);
  expect(chat.claude.requests[0]!.signal.aborted).toBe(true);
  await chat.idle();
  const [first, second] = chat.claude.requests;
  expect(first!.session).toBeNull();
  expect(second!.session).toBe("claude-session-1");
  expect(first!.text).not.toContain(DO_NOT_REPEAT);
  expect(second!.text).toContain("Fill in the two forms");
  expect(second!.text).toContain(DO_NOT_REPEAT);
  expect(chat.steps()).toEqual(["Opened the page", TRIED_AGAIN]);
  expect(chat.items("bot").map(({ text }) => text)).toEqual(["Both forms are in."]);
  expect(chat.items("error")).toEqual([]);
  expect(chat.lines).toContain("career: manager on claude (opus) sent nothing for 10 minutes");
  expect(chat.clock.waiting()).toBe(0);
});

test("a model that goes silent again stops with one clear message, even with another login ready", async () => {
  const chat = boot();
  chat.claude.turns.push(goesSilent, goesSilent);
  chat.say("Fill in the two forms");
  await until(() => chat.steps().length === 1, "the first try");
  chat.clock.pass(SILENT_MS);
  await until(() => chat.steps().length === 3, "the second try");
  chat.clock.pass(SILENT_MS);
  await chat.idle();
  expect(chat.claude.requests).toHaveLength(2);
  expect(chat.codex.requests).toHaveLength(0);
  expect(chat.items("error").map(({ text }) => text)).toEqual([STOPPED]);
  expect(chat.app.log.ofTypes(["turn.ended"], 0)).toMatchObject([{ status: "failed" }]);

  chat.claude.turns.push(goesSilent, says("Done."));
  chat.say("Go on");
  await until(() => chat.claude.requests.length === 3 && chat.steps().length === 4, "his next message");
  chat.clock.pass(SILENT_MS);
  await chat.idle();
  expect(chat.items("bot").map(({ text }) => text)).toEqual(["Done."]);
});

test("a model that says nothing at all, with another login ready, still gets only one more try", async () => {
  const chat = boot();
  const mute: Turn = (request) => cut(request.signal);
  chat.claude.turns.push(mute, mute);
  chat.say("Hello");
  await until(() => chat.claude.requests.length === 1, "the first try");
  chat.clock.pass(SILENT_MS);
  await until(() => chat.claude.requests.length === 2, "the second try");
  chat.clock.pass(SILENT_MS);
  await chat.idle();
  expect(chat.codex.requests).toHaveLength(0);
  expect(chat.items("error").map(({ text }) => text)).toEqual([STOPPED]);
});

test("the ten minutes start again at every sign of life, and another login's limits aren't one", async () => {
  const chat = boot();
  let emit: (event: HarnessEvent) => void = () => {};
  chat.claude.turns.push(async (request, say) => {
    emit = say;
    return goesSilent(request, say);
  }, says("Done."));
  chat.say("Write the essay");
  await until(() => chat.steps().length, "the first step");
  const [request] = chat.claude.requests;
  for (let i = 0; i < 6; i++) {
    chat.clock.pass(SILENT_MS - MINUTE);
    if (i % 2) emit({ type: "text", itemId: "essay", text: "word ".repeat(i), done: false });
    else request!.heard!(false);
  }
  expect(request!.signal.aborted).toBe(false);
  chat.clock.pass(SILENT_MS - MINUTE);
  emit({ type: "limits", limits: { harness: "claude", windows: [], blocked: false, at: Date.now() } });
  chat.clock.pass(MINUTE);
  expect(request!.signal.aborted).toBe(true);
  await chat.idle();
});

test("long quiet thinking and compaction are never silence", async () => {
  const chat = boot();
  const finish = Promise.withResolvers<string>();
  chat.claude.turns.push((request) => {
    request.heard!(true);
    return finish.promise;
  });
  chat.say("Think hard");
  await until(() => chat.claude.requests.length, "the turn");
  chat.clock.pass(5 * HOUR);
  expect(chat.claude.requests[0]!.signal.aborted).toBe(false);
  finish.resolve("42");
  await chat.idle();
  expect(chat.claude.requests).toHaveLength(1);
  expect(chat.items("error")).toEqual([]);
});

test("a long tool call is never silence, and the ten minutes start when it ends", async () => {
  const chat = boot();
  const backup = Promise.withResolvers<void>();
  let ended = false;
  chat.claude.turns.push(async (request, emit) => {
    await request.calls!.start("backup", "Bash");
    step(emit, "Ran the backup");
    await backup.promise;
    request.calls!.ended("backup");
    ended = true;
    return cut(request.signal);
  }, says("Backed up."));
  chat.say("Back up the photos");
  await until(() => chat.steps().length, "the call");
  chat.clock.pass(24 * HOUR);
  backup.resolve();
  await until(() => ended, "the call to end");
  chat.clock.pass(SILENT_MS - MINUTE);
  expect(chat.claude.requests[0]!.signal.aborted).toBe(false);
  chat.clock.pass(MINUTE);
  expect(chat.claude.requests[0]!.signal.aborted).toBe(true);
  await chat.idle();
});

test("a call held back for an update is never silence", async () => {
  const chat = boot();
  const token = `Bearer ${readFileSync(join(chat.home, "t3-mcp-token"), "utf8").trim()}`;
  const go = Promise.withResolvers<void>();
  let asking = false;
  chat.claude.turns.push(async (request, emit) => {
    step(emit, "Opened the page");
    await go.promise;
    const allowed = request.calls!.start("next", "Bash");
    asking = true;
    await Promise.race([allowed, cut(request.signal)]);
    return request.signal.aborted ? null : "Done.";
  });
  chat.say("Fill in the form");
  await until(() => chat.steps().length, "the first step");
  chat.app.askToRestart(token);
  go.resolve();
  await until(() => asking, "the held call");
  chat.clock.pass(3 * HOUR);
  expect(chat.claude.requests[0]!.signal.aborted).toBe(false);
});

test("an open card is never silence", async () => {
  const chat = boot();
  chat.claude.turns.push(async (request) =>
    chat.call(request, "need_you", { reason: "Tap yes on your phone.", site: "duo.example.test" }),
  );
  chat.say("Sign in");
  await until(() => chat.cards().length, "the card");
  chat.clock.pass(24 * HOUR);
  expect(chat.claude.requests[0]!.signal.aborted).toBe(false);
  expect(chat.bot().turn).toBeTruthy();
  expect(chat.cards()).toMatchObject([{ status: "open", waiter: { kind: "tool" } }]);
  expect(chat.claude.requests).toHaveLength(1);
});

test("Take over is never silence, on a card or while the model isn't in a call", async () => {
  const chat = boot();
  const take = { type: "screen.take", botId: "career", screen: "tab" } as const;
  const give = { type: "screen.give", botId: "career", heldMs: 1000, cancel: false } as const;
  chat.claude.turns.push(async (request, emit) => {
    await chat.call(request, "need_you", { reason: "Tap yes on your phone.", site: "duo.example.test" });
    step(emit, "Went back to the page");
    return cut(request.signal);
  }, says("Signed in."));
  chat.say("Sign in");
  await until(() => chat.cards().length, "the card");
  chat.send({ ...take, itemId: chat.cards()[0]!.id });
  chat.clock.pass(2 * HOUR);
  chat.send(give);
  await until(() => chat.steps().includes("Went back to the page"), "the bot to go on");
  chat.send({ ...take, itemId: null });
  chat.clock.pass(2 * HOUR);
  expect(chat.claude.requests[0]!.signal.aborted).toBe(false);
  chat.send(give);
  chat.clock.pass(SILENT_MS - MINUTE);
  expect(chat.claude.requests[0]!.signal.aborted).toBe(false);
  chat.clock.pass(MINUTE);
  await chat.idle();
  expect(chat.claude.requests).toHaveLength(2);
});

test("a manager whose helper is busy for hours isn't silent", async () => {
  const chat = boot();
  const export_ = Promise.withResolvers<void>();
  chat.claude.turns.push(async (request) => {
    await chat.call(request, "work", { brief: "Export the photos" });
    return "A helper is on it.";
  }, says("All exported."));
  chat.codex.turns.push(async (request, emit) => {
    await request.calls!.start("export", "commandExecution");
    step(emit, "Started the export");
    await Promise.race([export_.promise, cut(request.signal)]);
    request.calls!.ended("export");
    return request.signal.aborted ? null : "Exported 4,000 photos.";
  });
  chat.say("Export my photos");
  await until(() => chat.steps().includes("Started the export"), "the helper");
  await until(() => chat.items("bot").length, "the manager to finish its turn");
  chat.clock.pass(6 * HOUR);
  expect(chat.codex.requests[0]!.signal.aborted).toBe(false);
  export_.resolve();
  await chat.idle();
  expect(chat.claude.requests).toHaveLength(2);
  expect(chat.codex.requests).toHaveLength(1);
});

test("a Mac that slept gives the model ten new minutes after it wakes", async () => {
  const chat = boot();
  chat.claude.turns.push(goesSilent, says("Done."));
  chat.say("Fill in the form");
  await until(() => chat.steps().length, "the first step");
  const [request] = chat.claude.requests;
  chat.clock.pass(SILENT_MS - MINUTE);
  chat.clock.macSleeps(8 * HOUR);
  chat.clock.pass(SILENT_MS - MINUTE);
  expect(request!.signal.aborted).toBe(false);
  chat.clock.macSleeps(5 * MINUTE);
  chat.clock.pass(SILENT_MS - MINUTE);
  expect(request!.signal.aborted).toBe(false);
  chat.clock.pass(MINUTE);
  expect(request!.signal.aborted).toBe(true);
  await chat.idle();
});

test("a model that goes silent right after an approved send doesn't send twice", async () => {
  const chat = boot();
  const sent: string[] = [];
  const late: boolean[] = [];
  chat.claude.turns.push(
    async (request) => {
      await chat.call(request, "confirm_action", {
        action: "send",
        title: "Send the email?",
        site: "https://mail.example.test",
        email: { to: ["priya@example.test"], subject: "Friday", body: "I'm in." },
      });
      return "Ready when you are.";
    },
    async (request, emit) => {
      emit({ type: "accepted" });
      if (await request.calls!.start("click", "click Send")) sent.push("Friday");
      step(emit, "Clicked Send");
      request.calls!.ended("click");
      await cut(request.signal);
      late.push(await request.calls!.start("again", "click Send"));
      return null;
    },
    says("It's sent."),
  );
  chat.say("Tell Priya about Friday");
  await until(() => chat.cards().length, "the approval card");
  await chat.idle();
  expect(sent).toEqual([]);
  chat.send({ type: "card.answer", botId: "career", itemId: chat.cards()[0]!.id, answer: { type: "approve" } });
  await until(() => chat.steps().includes("Clicked Send"), "the send");
  chat.clock.pass(SILENT_MS);
  await chat.idle();
  const [, answered, again] = chat.claude.requests;
  expect(answered!.answerId).toBe(`card:${chat.cards()[0]!.id}`);
  expect(again).toMatchObject({ session: "claude-session-1", text: expect.stringContaining(DO_NOT_REPEAT) });
  expect(again!.answerId).toBeUndefined();
  expect(sent).toEqual(["Friday"]);
  expect(late).toEqual([false]);
  expect(chat.items("bot").at(-1)?.text).toBe("It's sent.");
});

test("an answer the silent model never took is delivered once more, then he hears about it", async () => {
  const chat = boot();
  const mute: Turn = (request) => cut(request.signal);
  chat.claude.turns.push(
    async (request) => {
      await chat.call(request, "ask_question", { question: "Which day?", options: ["Monday", "Tuesday"] });
      return "Tell me the day.";
    },
    mute,
    mute,
  );
  chat.say("Book the dentist");
  await until(() => chat.cards().length, "the question");
  await chat.idle();
  chat.send({
    type: "card.answer",
    botId: "career",
    itemId: chat.cards()[0]!.id,
    answer: { type: "option", key: "A" },
  });
  await until(() => chat.claude.requests.length === 2, "the answer");
  chat.clock.pass(SILENT_MS);
  await until(() => chat.claude.requests.length === 3, "the second delivery");
  expect(chat.claude.requests[2]!.answerId).toBe(chat.claude.requests[1]!.answerId!);
  chat.clock.pass(SILENT_MS);
  await chat.idle();
  expect(chat.codex.requests).toHaveLength(0);
  expect(chat.items("error")).toMatchObject([
    { text: expect.stringContaining("couldn't confirm receipt of your card answer. Check the chat before") },
  ]);
});

test("a silent helper tries once more in its own session, then tells the manager", async () => {
  const chat = boot();
  let report = "";
  chat.claude.turns.push(
    async (request) => {
      await chat.call(request, "work", { brief: "Order the ink" });
      return "A helper is on it.";
    },
    async (request) => {
      report = request.text;
      return "The helper got stuck.";
    },
  );
  chat.codex.turns.push(goesSilent, goesSilent);
  chat.say("Order ink");
  await until(() => chat.steps().includes("Opened the page"), "the helper");
  await until(() => chat.items("bot").length, "the manager to finish its turn");
  chat.clock.pass(SILENT_MS);
  await until(() => chat.steps().filter((title) => title === "Opened the page").length === 2, "the second try");
  expect(chat.codex.requests[1]!.session).toBe("codex-session-1");
  expect(chat.codex.requests[1]!.text).toContain("Order the ink");
  expect(chat.codex.requests[1]!.text).toContain("Do not repeat actions or assume approval.");
  chat.clock.pass(SILENT_MS);
  await chat.idle();
  expect(chat.codex.requests).toHaveLength(2);
  expect(chat.steps().filter((title) => title === TRIED_AGAIN)).toHaveLength(1);
  expect(report).toContain(
    "Failed: The model sent nothing for 10 minutes. Chitti already tried once more. Verify what already happened before repeating any action.",
  );
  expect(chat.app.log.ofTypes(["work.ended"], 0)).toMatchObject([
    { status: "failed", error: "The model sent nothing for 10 minutes." },
  ]);
});

test("Stop on a silent model is a stop, not a retry", async () => {
  const chat = boot();
  const leaves = Promise.withResolvers<void>();
  chat.claude.turns.push(async (request, emit) => {
    await goesSilent(request, emit);
    await leaves.promise;
    return null;
  });
  chat.say("Fill in the form");
  await until(() => chat.steps().length, "the first step");
  chat.clock.pass(SILENT_MS);
  chat.send({ type: "turn.stop", botId: "career" });
  leaves.resolve();
  await chat.idle();
  expect(chat.claude.requests).toHaveLength(1);
  expect(chat.items("error")).toEqual([]);
  expect(chat.steps()).toEqual(["Opened the page"]);
});
