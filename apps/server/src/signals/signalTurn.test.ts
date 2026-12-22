import { afterEach, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { EventBody, PhoneNotification, Trigger } from "@chitti/core/protocol";
import { phoneSignal, SIGNAL_TURNS_PER_HOUR } from "@chitti/core/signals.logic";
import { createRunner } from "../bots/runner.ts";
import { openEventLog } from "../events/eventLog.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import type { HarnessEvent, TurnRequest, TurnResult } from "../harness/harness.ts";
import { createLeases } from "../leases/leases.ts";
import { createSignals } from "./signals.ts";

const closing: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0)) await close();
});

const uber: Trigger = { kind: "phone.notification", app: "Uber", words: [] };

const ride = (title = "Your driver is arriving", text = "Camry"): PhoneNotification => ({
  key: "0|com.ubercab|1",
  package: "com.ubercab",
  app: "Uber",
  title,
  text,
  at: 1,
});

class Harness extends FakeHarness {
  failNext = false;
  failAlways = false;
  silentOnce = false;
  running = 0;
  mostAtOnce = 0;
  readonly texts: string[] = [];
  override async run(request: TurnRequest, emit: (event: HarnessEvent) => void): Promise<TurnResult> {
    this.running++;
    this.mostAtOnce = Math.max(this.mostAtOnce, this.running);
    try {
      return await this.answer(request, emit);
    } finally {
      this.running--;
    }
  }
  private async answer(request: TurnRequest, emit: (event: HarnessEvent) => void): Promise<TurnResult> {
    this.texts.push(request.text);
    if (this.silentOnce) {
      this.silentOnce = false;
      await new Promise((resolve) => request.signal.addEventListener("abort", resolve));
      return { session: request.session ?? "", status: "interrupted", error: null };
    }
    if (this.failAlways) return { session: request.session ?? "", status: "failed", error: "boom" };
    if (this.failNext) {
      this.failNext = false;
      return { session: "", status: "failed", error: "You've hit your usage limit" };
    }
    return super.run(request, emit);
  }
}

async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 400; i++) {
    if (check()) return;
    await Bun.sleep(5);
  }
  throw new Error(`timed out waiting: ${what}`);
}

function setup({ failFirst = false, failAlways = false, silentOnce = false, delayMs = 5 } = {}) {
  const home = mkdtempSync(join(tmpdir(), "chitti-signal-turn-"));
  const log = openEventLog(join(home, "events.sqlite"));
  const bodies: EventBody[] = [
    {
      type: "bot.created",
      bot: {
        id: "errands",
        color: "green",
        blob: 0,
        job: "",
        task: "",
        apps: ["phone.notifications"],
        skills: [],
        createdAt: 0,
      },
    },
    {
      type: "routine.added",
      routine: {
        id: "rides",
        botId: "errands",
        title: "Rides",
        prompt: "Tell him.",
        schedule: uber,
        enabled: true,
        createdAt: 0,
        lastRunAt: null,
      },
    },
    { type: "session.started", botId: "errands", harness: "claude", session: "old-session", reason: "first" },
  ];
  log.append(...bodies);
  const harness = new Harness("claude", delayMs);
  harness.failNext = failFirst;
  harness.failAlways = failAlways;
  harness.silentOnce = silentOnce;
  const lives: unknown[] = [];
  const waiting: (() => void)[] = [];
  const leases = createLeases(log);
  const runner = createRunner({
    log,
    leases,
    manager: "opus",
    harnesses: { claude: harness, ...(failFirst ? { codex: harness } : {}) },
    tools: () => ({ url: "http://127.0.0.1:1/mcp", token: "t", agent: "manager" }),
    browser: () => new Promise((resolve) => waiting.push(() => resolve(null))),
    home,
    sharedSkills: null,
    newId: () => crypto.randomUUID(),
    live: (l) => lives.push(l),
  });
  const signals = createSignals({ log, batchMs: 0, wake: (botId, turn) => runner.send(botId, turn) });
  closing.push(
    () => until(() => !runner.isRunning("errands"), "the last turn to end"),
    () => signals.close(),
    () => runner.close(),
    () => log.close(),
  );
  const bot = () => log.state().bots.errands!;
  const signalTexts = () => harness.texts.filter((t) => t.startsWith("[Signal]"));
  const ran = () => log.since(0).filter((e) => e.type === "signals.ran").length;
  return {
    lives,
    log,
    runner,
    harness,
    signals,
    bot,
    signalTexts,
    ran,
    browserAsked: () => until(() => waiting.length > 0, "the runner to ask for the browser"),
    openBrowser: async () => {
      await until(() => waiting.length > 0, "the runner to ask for the browser");
      waiting.shift()!();
    },
    pause: () => {
      log.append({ type: "bot.updated", botId: "errands", patch: { paused: true } });
      runner.pause("errands");
    },
    resume: () => {
      log.append({ type: "bot.updated", botId: "errands", patch: { paused: false } });
      runner.pickUp("errands");
    },
    openBrowserUntil: async (check: () => boolean, what: string) => {
      for (let i = 0; i < 400 && !check(); i++) {
        waiting.shift()?.();
        await Bun.sleep(5);
      }
      if (!check()) throw new Error(`timed out waiting: ${what}`);
    },
    idle: () => until(() => !bot().turn && !runner.isRunning("errands"), "the turn to end"),
  };
}

test("RevokedNeverDelivers across retries: access taken during a retry's wait never reaches the fresh session", async () => {
  const t = setup({ failFirst: true });
  t.signals.receive(phoneSignal("pixel-123456", ride()));
  await t.openBrowser();
  await until(() => t.signalTexts().length === 1, "the first try");
  await t.browserAsked();
  t.log.append({ type: "bot.updated", botId: "errands", patch: { apps: [] } });
  await t.openBrowser();
  await t.idle();
  expect(t.signalTexts().length).toBe(1);
  expect(t.ran()).toBe(1);
  expect(t.bot().signals!.pending).toEqual([]);
});

test("a failed try puts its signals back and the retry takes them again, counted as one run", async () => {
  const t = setup({ failFirst: true });
  t.signals.receive(phoneSignal("pixel-123456", ride()));
  await t.openBrowser();
  await t.openBrowser();
  await until(() => t.signalTexts().length === 2, "the retry");
  await t.idle();
  const signalOf = (text: string) => text.split("\n\n")[0];
  expect(signalOf(t.signalTexts()[1]!)).toBe(signalOf(t.signalTexts()[0]!));
  const returned = t.log.since(0).filter((e) => e.type === "signals.returned");
  expect(returned.map((e) => e.type === "signals.returned" && e.retrying)).toEqual([true]);
  expect(t.bot().signals!.runs.length).toBe(1);
  expect(t.bot().signals!.pending).toEqual([]);
});

test("a signal turn whose signals are gone by the time the browser opens never starts, so nothing shows as working", async () => {
  const t = setup();
  t.signals.receive(phoneSignal("pixel-123456", ride()));
  await t.browserAsked();
  t.log.append({ type: "bot.updated", botId: "errands", patch: { apps: [] } });
  await t.openBrowser();
  await Bun.sleep(20);
  expect(t.log.since(0).some((e) => e.type === "turn.started")).toBe(false);
  expect(t.harness.texts).toEqual([]);
});

test("QuietLeavesNoLabel: after a [quiet] signal turn, his next ordinary reply carries no routine label", async () => {
  const t = setup();
  t.signals.receive(phoneSignal("pixel-123456", ride("50% off your next ride", "promo ends Sunday")));
  await t.openBrowser();
  await until(() => t.signalTexts().length === 1, "the signal turn");
  await t.idle();
  expect(t.bot().items.filter((i) => i.kind === "bot")).toEqual([]);
  expect(t.bot().routineRan).toBeUndefined();
  t.runner.send("errands", "what's up?");
  await t.openBrowser();
  await until(() => t.bot().items.some((i) => i.kind === "bot"), "his reply");
  const reply = t.bot().items.find((i) => i.kind === "bot");
  expect(reply).toMatchObject({ text: "Got it: what's up?" });
  expect(reply && "routine" in reply ? reply.routine : undefined).toBeUndefined();
});

test("when every try fails the signals keep waiting, and the hourly cap stops the retries", async () => {
  const t = setup({ failAlways: true });
  t.signals.receive(phoneSignal("pixel-123456", ride()));
  await t.openBrowserUntil(() => t.signalTexts().length === SIGNAL_TURNS_PER_HOUR, "a full hour of failed tries");
  await t.idle();
  await Bun.sleep(30);
  expect(t.signalTexts().length).toBe(SIGNAL_TURNS_PER_HOUR);
  expect(t.bot().signals!.pending.length).toBe(1);
  expect(t.bot().signals!.runs.length).toBe(SIGNAL_TURNS_PER_HOUR);
  expect(t.bot().items.filter((i) => i.kind === "error").length).toBe(SIGNAL_TURNS_PER_HOUR);
});

test("U3: a signal turn that stays quiet never shows as working: no turn start, no typing", async () => {
  const t = setup();
  t.signals.receive(phoneSignal("pixel-123456", ride("50% off your next ride", "promo ends Sunday")));
  await t.openBrowser();
  await until(() => t.signalTexts().length === 1, "the signal turn");
  await t.idle();
  expect(t.log.since(0).some((e) => e.type === "turn.started")).toBe(false);
  expect(t.lives.filter((l) => (l as { text: string | null }).text !== null)).toEqual([]);
  expect(t.log.since(0).some((e) => e.type === "turn.ended")).toBe(true);
});

test("a quiet signal turn still in its model call counts as running, so a deploy waits for it instead of losing its signals", async () => {
  const t = setup({ silentOnce: true });
  t.signals.receive(phoneSignal("pixel-123456", ride()));
  await t.openBrowser();
  await until(() => t.signalTexts().length === 1, "the signal call");
  expect(t.bot().turn).toBeNull();
  expect(t.runner.isRunning("errands")).toBe(true);
  t.runner.stop("errands");
  await t.idle();
});

test("a signal turn that has something to say shows as working once it starts writing, with its routine label", async () => {
  const t = setup();
  t.signals.receive(phoneSignal("pixel-123456", ride()));
  await t.openBrowser();
  await until(() => t.bot().items.some((i) => i.kind === "bot"), "the reply");
  const started = t.log.since(0).find((e) => e.type === "turn.started");
  const ran = t.log.since(0).find((e) => e.type === "signals.ran");
  expect(started && ran && started.seq > ran.seq).toBe(true);
  expect(t.bot().items.find((i) => i.kind === "bot")).toMatchObject({ routine: "Rides" });
});

test("QuietLeavesNoLabel with his message: a reply to what he wrote during a [quiet] signal call carries no label", async () => {
  const t = setup({ delayMs: 150 });
  t.signals.receive(phoneSignal("pixel-123456", ride("50% off your next ride", "promo ends Sunday")));
  await t.openBrowser();
  await until(() => t.signalTexts().length === 1, "the signal call");
  t.runner.send("errands", "Hello");
  await t.openBrowserUntil(() => t.signalTexts().length === 2, "his reply and then the rest of the run");
  await t.idle();
  const replies = t.bot().items.filter((i) => i.kind === "bot");
  expect(replies.map((r) => (r.kind === "bot" ? r.text : ""))).toEqual(["Got it: Hello"]);
  expect(replies[0] && "routine" in replies[0] ? replies[0].routine : undefined).toBeUndefined();
});

test("OneModelCallPerBot: his message while a retry waits for the browser is answered first, and the signals come after", async () => {
  const t = setup({ failFirst: true });
  t.signals.receive(phoneSignal("pixel-123456", ride()));
  await t.openBrowser();
  await until(() => t.signalTexts().length === 1, "the first try");
  await t.browserAsked();
  t.runner.send("errands", "Hello");
  await t.openBrowserUntil(() => t.signalTexts().length === 2, "the signals after his message");
  await t.idle();
  expect(t.harness.texts.map((x) => (x.startsWith("Hello") ? "his message" : "signals"))).toEqual([
    "signals",
    "his message",
    "signals",
  ]);
  expect(t.harness.mostAtOnce).toBe(1);
});

test("PausedNeverConsumes: a pause while the browser opens leaves the signals waiting, and they arrive after he resumes the bot", async () => {
  const t = setup();
  t.signals.receive(phoneSignal("pixel-123456", ride()));
  await t.browserAsked();
  t.pause();
  await t.openBrowser();
  await Bun.sleep(20);
  expect(t.ran()).toBe(0);
  expect(t.bot().signals!.pending.length).toBe(1);
  expect(t.bot().turn).toBeNull();
  expect(t.harness.texts).toEqual([]);
  t.resume();
  await t.openBrowserUntil(() => t.signalTexts().length === 1, "the signal turn after he resumes the bot");
  expect(t.ran()).toBe(1);
});

test("InterruptedReturns: a call cut off before the model took it puts the signals back, and they arrive after he resumes the bot", async () => {
  const t = setup({ silentOnce: true });
  t.signals.receive(phoneSignal("pixel-123456", ride()));
  await t.openBrowser();
  await until(() => t.signalTexts().length === 1, "the first call");
  t.pause();
  await t.idle();
  expect(t.bot().signals!.pending.length).toBe(1);
  expect(t.bot().signals!.runs.length).toBe(0);
  t.resume();
  await t.openBrowserUntil(() => t.signalTexts().length === 2, "the signal turn after he resumes the bot");
  await t.idle();
  expect(t.bot().signals!.pending).toEqual([]);
});

test("signals a failed first try took go back to waiting when he pauses the bot before the retry", async () => {
  const t = setup({ failFirst: true });
  t.signals.receive(phoneSignal("pixel-123456", ride()));
  await t.openBrowser();
  await until(() => t.signalTexts().length === 1, "the first try");
  await t.browserAsked();
  t.pause();
  await t.openBrowser();
  await t.idle();
  expect(t.signalTexts().length).toBe(1);
  expect(t.bot().signals!.pending.length).toBe(1);
  t.resume();
  await t.openBrowserUntil(() => t.signalTexts().length === 2, "the signal turn after he resumes the bot");
  expect(t.ran()).toBe(2);
});
